//! 1.7.0：桌面端内置「局域网同步服务」——家里电脑当同步端，手机同 Wi-Fi 直连，不用买云服务器。
//! 最小 HTTP/1.1 服务（纯 std TcpListener，不引新 crate）：/api/health、/api/sync/pair、/api/sync/push、/api/sync/pull。
//! 鉴权：6 位一次性配对码换设备 token（Bearer）；数据落盘 app_local_data_dir/lan-sync/store.json（tmp+rename）。
//! 冲突规则（LWW）：新推上来的 clientStamp 大于服务端记录的 clientStamp 才覆盖；相等同内容幂等接受；带内的 acceptedIds 供客户端对账。

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
mod desktop {
  use serde::{Deserialize, Serialize};
  use serde_json::{json, Value};
  use std::collections::HashMap;
  use std::fs;
  use std::io::{Read, Write};
  use std::net::{TcpListener, TcpStream, UdpSocket};
  use std::path::{Path, PathBuf};
  use std::sync::{Mutex, OnceLock};
  use std::time::{Duration, SystemTime, UNIX_EPOCH};

  const DEFAULT_PORT: u16 = 39745;
  const MAX_PORTS: u16 = 10;
  const CODE_TTL_MS: u64 = 5 * 60 * 1000;

  #[derive(Serialize, Deserialize, Clone, Default)]
  struct Device {
    id: String,
    name: String,
    token: String,
    #[serde(rename = "pairedAt", default)]
    paired_at: u64,
  }

  #[derive(Serialize, Deserialize, Clone, Default)]
  struct StoredItem {
    coll: String,
    id: String,
    #[serde(default)]
    data: Value,
    #[serde(rename = "updatedAt", default)]
    updated_at: u64,
    #[serde(default)]
    deleted: bool,
    #[serde(rename = "clientStamp", default)]
    client_stamp: u64,
    #[serde(default)]
    seq: u64,
  }

  #[derive(Serialize, Deserialize, Clone, Default)]
  struct Store {
    #[serde(rename = "lastTime", default)]
    last_time: u64,
    #[serde(default)]
    seq: u64,
    #[serde(default)]
    devices: Vec<Device>,
    #[serde(default)]
    items: HashMap<String, StoredItem>,
  }

  struct State {
    dir: PathBuf,
    store: Store,
    port: u16,
    code: Option<(String, u64)>,
  }

  static STATE: OnceLock<Mutex<State>> = OnceLock::new();

  fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
  }

  fn rand_u64() -> u64 {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut h = RandomState::new().build_hasher();
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    h.write_u128(nanos);
    h.write_u64(std::process::id() as u64);
    h.finish()
  }

  fn rand_hex(bytes: usize) -> String {
    let mut out = String::new();
    while out.len() < bytes * 2 {
      out.push_str(&format!("{:016x}", rand_u64()));
    }
    out.truncate(bytes * 2);
    out
  }

  fn store_path(dir: &Path) -> PathBuf { dir.join("store.json") }

  fn load_store(dir: &Path) -> Store {
    match fs::read_to_string(store_path(dir)) {
      Ok(text) => serde_json::from_str::<Store>(&text).unwrap_or_default(),
      Err(_) => Store::default(),
    }
  }

  fn save_store(dir: &Path, store: &Store) {
    let _ = fs::create_dir_all(dir);
    let Ok(text) = serde_json::to_string(store) else { return };
    let tmp = dir.join("store.json.tmp");
    if fs::write(&tmp, text).is_ok() {
      let _ = fs::rename(&tmp, store_path(dir));
    }
  }

  fn lan_ips() -> Vec<String> {
    let mut ips: Vec<String> = Vec::new();
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
      if sock.connect("10.255.255.255:1").is_ok() {
        if let Ok(addr) = sock.local_addr() {
          let ip = addr.ip().to_string();
          if !ip.starts_with("127.") && !ips.contains(&ip) {
            ips.push(ip);
          }
        }
      }
    }
    ips
  }

  fn err_json(code: &str, message: &str) -> Value {
    json!({ "error": { "code": code, "message": message } })
  }

  fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
  }

  fn url_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
      match bytes[i] {
        b'%' if i + 2 < bytes.len() => {
          let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
          match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
            Some(v) => { out.push(v); i += 3; }
            None => { out.push(b'%'); i += 1; }
          }
        }
        b'+' => { out.push(b' '); i += 1; }
        c => { out.push(c); i += 1; }
      }
    }
    String::from_utf8_lossy(&out).to_string()
  }

  fn respond(stream: &mut TcpStream, status: u16, body: Value) -> std::io::Result<()> {
    let reason = match status {
      200 => "OK",
      204 => "No Content",
      400 => "Bad Request",
      401 => "Unauthorized",
      403 => "Forbidden",
      404 => "Not Found",
      410 => "Gone",
      413 => "Payload Too Large",
      _ => "Error",
    };
    let text = if status == 204 { String::new() } else { body.to_string() };
    let head = format!(
      "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Authorization, Content-Type\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Private-Network: true\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
      text.len()
    );
    stream.write_all(head.as_bytes())?;
    if !text.is_empty() {
      stream.write_all(text.as_bytes())?;
    }
    stream.flush()
  }

  fn authed(state: &State, token: &str) -> bool {
    !token.is_empty() && state.store.devices.iter().any(|d| d.token == token)
  }

  #[derive(Deserialize)]
  struct PairReq {
    #[serde(default)]
    code: String,
    #[serde(default)]
    device: String,
  }

  fn handle_pair(state: &mut State, body: &[u8]) -> (u16, Value) {
    let Ok(req) = serde_json::from_slice::<PairReq>(body) else {
      return (400, err_json("bad_request", "请求格式不对"));
    };
    let now = now_ms();
    let Some((expected, expires_at)) = state.code.clone() else {
      return (400, err_json("no_code", "电脑上还没生成配对码，请先在电脑端点「生成配对码」"));
    };
    if now > expires_at {
      state.code = None;
      return (410, err_json("code_expired", "配对码已过期（5 分钟有效），请在电脑端重新生成"));
    }
    if req.code.trim() != expected {
      return (403, err_json("bad_code", "配对码不对，请核对电脑上显示的 6 位数字"));
    }
    // 一次性：用过即作废，防重放
    state.code = None;
    let raw_name = req.device.trim();
    let name = if raw_name.is_empty() { "手机".to_string() } else { raw_name.chars().take(32).collect() };
    let device_id = format!("dev-{}", rand_hex(6));
    let token = rand_hex(32);
    state.store.devices.push(Device { id: device_id.clone(), name: name.clone(), token: token.clone(), paired_at: now });
    save_store(&state.dir, &state.store);
    let server_time = state.store.last_time.max(now);
    (200, json!({ "token": token, "deviceId": device_id, "deviceName": name, "serverTime": server_time }))
  }

  #[derive(Deserialize)]
  struct PushReq {
    #[serde(default)]
    items: Vec<PushItem>,
  }

  #[derive(Deserialize)]
  struct PushItem {
    #[serde(default)]
    coll: String,
    #[serde(default)]
    id: String,
    #[serde(default)]
    data: Value,
    #[serde(rename = "updatedAt", default)]
    updated_at: f64,
    #[serde(default)]
    deleted: bool,
  }

  fn valid_coll(coll: &str) -> bool {
    !coll.is_empty() && coll.len() <= 40 && coll.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
  }

  fn handle_push(state: &mut State, token: &str, body: &[u8]) -> (u16, Value) {
    if !authed(state, token) {
      return (401, err_json("unauthorized", "还没配对或配对已失效，请重新用配对码连一次电脑"));
    }
    let Ok(req) = serde_json::from_slice::<PushReq>(body) else {
      return (400, err_json("bad_request", "请求格式不对"));
    };
    let now = now_ms();
    let mut accepted: u64 = 0;
    let mut rejected: u64 = 0;
    let mut accepted_ids: Vec<String> = Vec::new();
    let mut rejected_ids: Vec<String> = Vec::new();
    let mut dirty = false;
    for item in req.items {
      let key = format!("{}::{}", item.coll, item.id);
      if !valid_coll(&item.coll) || item.id.is_empty() || item.id.len() > 200 || item.id.chars().any(|c| c.is_whitespace() || c == ':') {
        rejected += 1;
        rejected_ids.push(key);
        continue;
      }
      if !item.updated_at.is_finite() || item.updated_at < 0.0 {
        rejected += 1;
        rejected_ids.push(key);
        continue;
      }
      // 客户端时钟超前的钳到 now+60s，避免一台错表设备永远霸占最新版本
      let stamp = (item.updated_at as u64).min(now.saturating_add(60_000));
      let data = if item.deleted { json!({}) } else { item.data };
      if let Some(existing) = state.store.items.get(&key) {
        if stamp < existing.client_stamp {
          rejected += 1;
          rejected_ids.push(key);
          continue;
        }
        if stamp == existing.client_stamp {
          let same = existing.deleted == item.deleted && (item.deleted || existing.data == data);
          if same {
            // 幂等：同 stamp 同内容重复推（网络重试）→ 当已接受，客户端才能对账通过
            accepted += 1;
            accepted_ids.push(key);
          } else {
            rejected += 1;
            rejected_ids.push(key);
          }
          continue;
        }
      }
      state.store.last_time = state.store.last_time.saturating_add(1).max(now);
      state.store.seq = state.store.seq.saturating_add(1);
      let seq = state.store.seq;
      let server_time = state.store.last_time;
      state.store.items.insert(key.clone(), StoredItem {
        coll: item.coll.clone(),
        id: item.id.clone(),
        data,
        updated_at: server_time,
        deleted: item.deleted,
        client_stamp: stamp,
        seq,
      });
      accepted += 1;
      accepted_ids.push(key);
      dirty = true;
    }
    if dirty {
      save_store(&state.dir, &state.store);
    }
    let server_time = state.store.last_time.max(now);
    (200, json!({
      "accepted": accepted,
      "skipped": 0,
      "rejected": rejected,
      "serverTime": server_time,
      "acceptedIds": accepted_ids,
      "rejectedIds": rejected_ids,
    }))
  }

  fn parse_u64(map: &HashMap<String, String>, key: &str) -> u64 {
    map.get(key).and_then(|v| v.trim().parse::<u64>().ok()).unwrap_or(0)
  }

  fn handle_pull(state: &State, token: &str, query: &str) -> (u16, Value) {
    if !authed(state, token) {
      return (401, err_json("unauthorized", "还没配对或配对已失效，请重新用配对码连一次电脑"));
    }
    let params: HashMap<String, String> = query
      .split('&')
      .filter(|kv| !kv.is_empty())
      .filter_map(|kv| kv.split_once('=').map(|(k, v)| (k.to_string(), url_decode(v))))
      .collect();
    let since = parse_u64(&params, "since");
    let page_since = parse_u64(&params, "pageSince");
    let after_seq = parse_u64(&params, "afterSeq");
    let limit = parse_u64(&params, "limit").clamp(1, 2000) as usize;

    let mut matched: Vec<&StoredItem> = state
      .store
      .items
      .values()
      .filter(|it| {
        if page_since > 0 {
          it.updated_at > page_since || (it.updated_at == page_since && it.seq > after_seq)
        } else {
          it.updated_at > since
        }
      })
      .collect();
    matched.sort_by_key(|it| (it.updated_at, it.seq));
    let has_more = matched.len() > limit;
    let page: Vec<&StoredItem> = matched.into_iter().take(limit).collect();
    let items: Vec<Value> = page
      .iter()
      .map(|it| {
        json!({
          "coll": it.coll,
          "id": it.id,
          "data": if it.deleted { json!({}) } else { it.data.clone() },
          "updatedAt": it.updated_at,
          "deleted": it.deleted,
        })
      })
      .collect();
    let last_updated = page.last().map(|it| it.updated_at);
    let last_seq = page.last().map(|it| it.seq);
    let now = now_ms();
    (200, json!({
      "serverTime": state.store.last_time.max(now),
      "items": items,
      "hasMore": has_more,
      "lastUpdatedAt": last_updated,
      "lastSeq": last_seq,
    }))
  }

  fn handle_conn(mut stream: TcpStream) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let mut buf: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 8192];
    let header_end;
    loop {
      let n = stream.read(&mut tmp)?;
      if n == 0 { return Ok(()); }
      buf.extend_from_slice(&tmp[..n]);
      if let Some(pos) = find_header_end(&buf) { header_end = pos; break; }
      if buf.len() > 64 * 1024 { return Ok(()); }
    }
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.split("\r\n");
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_ascii_uppercase();
    let target = parts.next().unwrap_or("/").to_string();
    let mut content_length: usize = 0;
    let mut auth = String::new();
    for line in lines {
      if let Some((k, v)) = line.split_once(':') {
        let k = k.trim().to_ascii_lowercase();
        if k == "content-length" {
          content_length = v.trim().parse().unwrap_or(0);
        } else if k == "authorization" {
          auth = v.trim().to_string();
        }
      }
    }
    if content_length > 4 * 1024 * 1024 {
      return respond(&mut stream, 413, err_json("too_large", "单次推送太大，请分批"));
    }
    let mut body = buf[header_end + 4..].to_vec();
    while body.len() < content_length {
      let n = stream.read(&mut tmp)?;
      if n == 0 { break; }
      body.extend_from_slice(&tmp[..n]);
    }
    body.truncate(content_length.min(body.len()));

    if method == "OPTIONS" {
      return respond(&mut stream, 204, Value::Null);
    }
    let (path, query) = match target.split_once('?') {
      Some((p, q)) => (p, Some(q)),
      None => (target.as_str(), None),
    };
    let token = auth.strip_prefix("Bearer ").map(str::trim).unwrap_or("").to_string();

    let (status, payload): (u16, Value) = if method == "GET" && path == "/api/health" {
      (200, json!({ "ok": true, "service": "uziliao-lan-sync", "serverTime": now_ms() }))
    } else if method == "POST" && path == "/api/sync/pair" {
      match STATE.get() {
        Some(lock) => match lock.lock() {
          Ok(mut st) => handle_pair(&mut st, &body),
          Err(_) => (500, err_json("internal", "同步服务内部错误")),
        },
        None => (400, err_json("not_running", "电脑端同步服务未启动")),
      }
    } else if method == "POST" && path == "/api/sync/push" {
      match STATE.get() {
        Some(lock) => match lock.lock() {
          Ok(mut st) => handle_push(&mut st, &token, &body),
          Err(_) => (500, err_json("internal", "同步服务内部错误")),
        },
        None => (400, err_json("not_running", "电脑端同步服务未启动")),
      }
    } else if method == "GET" && path == "/api/sync/pull" {
      match STATE.get() {
        Some(lock) => match lock.lock() {
          Ok(st) => handle_pull(&st, &token, query.unwrap_or("")),
          Err(_) => (500, err_json("internal", "同步服务内部错误")),
        },
        None => (400, err_json("not_running", "电脑端同步服务未启动")),
      }
    } else {
      (404, err_json("not_found", "接口不存在"))
    };
    respond(&mut stream, status, payload)
  }

  pub fn start(dir: PathBuf) {
    if STATE.get().is_some() { return; }
    let _ = fs::create_dir_all(&dir);
    let mut bound: Option<(TcpListener, u16)> = None;
    for offset in 0..MAX_PORTS {
      let port = DEFAULT_PORT.saturating_add(offset);
      if let Ok(listener) = TcpListener::bind(("0.0.0.0", port)) {
        bound = Some((listener, port));
        break;
      }
    }
    let Some((listener, port)) = bound else {
      log::warn!("[lan-sync] 端口 {DEFAULT_PORT}-{} 都被占用，局域网同步服务未启动", DEFAULT_PORT + MAX_PORTS - 1);
      return;
    };
    let store = load_store(&dir);
    let state = State { dir, store, port, code: None };
    if STATE.set(Mutex::new(state)).is_err() { return; }
    let _ = std::thread::Builder::new().name("lan-sync".into()).spawn(move || {
      for stream in listener.incoming() {
        if let Ok(s) = stream {
          let _ = std::thread::Builder::new().name("lan-sync-conn".into()).spawn(move || {
            let _ = handle_conn(s);
          });
        }
      }
    });
  }

  pub fn info() -> Result<Value, String> {
    let lock = STATE.get().ok_or_else(|| "局域网同步服务未启动".to_string())?;
    let st = lock.lock().map_err(|_| "同步服务内部错误".to_string())?;
    let mut urls = lan_ips().into_iter().map(|ip| format!("http://{ip}:{}", st.port)).collect::<Vec<_>>();
    urls.push(format!("http://127.0.0.1:{}", st.port));
    let devices: Vec<Value> = st.store.devices.iter().map(|d| json!({ "id": d.id, "name": d.name, "pairedAt": d.paired_at })).collect();
    Ok(json!({
      "running": true,
      "port": st.port,
      "urls": urls,
      "devices": devices,
      "itemCount": st.store.items.len(),
      "codeActive": st.code.is_some(),
    }))
  }

  pub fn new_code() -> Result<Value, String> {
    let lock = STATE.get().ok_or_else(|| "局域网同步服务未启动".to_string())?;
    let mut st = lock.lock().map_err(|_| "同步服务内部错误".to_string())?;
    let code = format!("{:06}", rand_u64() % 1_000_000);
    let expires_at = now_ms() + CODE_TTL_MS;
    st.code = Some((code.clone(), expires_at));
    Ok(json!({ "code": code, "expiresAt": expires_at }))
  }

  /// 电脑本机绑定自己（不走配对码，免得占掉给手机的那一串）：直接发本机设备 token，地址固定 127.0.0.1。
  pub fn pair_self() -> Result<Value, String> {
    let lock = STATE.get().ok_or_else(|| "局域网同步服务未启动".to_string())?;
    let mut st = lock.lock().map_err(|_| "同步服务内部错误".to_string())?;
    let token = match st.store.devices.iter().find(|d| d.id == "dev-self") {
      Some(existing) => existing.token.clone(),
      None => {
        let token = rand_hex(32);
        st.store.devices.push(Device { id: "dev-self".into(), name: "本机电脑".into(), token: token.clone(), paired_at: now_ms() });
        save_store(&st.dir, &st.store);
        token
      }
    };
    Ok(json!({ "token": token, "baseUrl": format!("http://127.0.0.1:{}", st.port) }))
  }

  #[cfg(test)]
  mod tests {
    use super::*;

    fn temp_state() -> State {
      let dir = std::env::temp_dir().join(format!("lan-sync-test-{}", rand_hex(6)));
      let _ = fs::create_dir_all(&dir);
      State { dir, store: Store::default(), port: 39745, code: None }
    }

    fn pair(st: &mut State) -> String {
      let code = format!("{:06}", rand_u64() % 1_000_000);
      st.code = Some((code.clone(), now_ms() + CODE_TTL_MS));
      let body = json!({ "code": code, "device": "测试手机" }).to_string();
      let (status, res) = handle_pair(st, body.as_bytes());
      assert_eq!(status, 200);
      res["token"].as_str().unwrap().to_string()
    }

    fn push(st: &mut State, token: &str, items: Value) -> (u16, Value) {
      let body = json!({ "items": items }).to_string();
      handle_push(st, token, body.as_bytes())
    }

    fn pull(st: &State, token: &str, query: &str) -> (u16, Value) {
      handle_pull(st, token, query)
    }

    #[test]
    fn pair_code_is_one_time_and_checks_value_and_expiry() {
      let mut st = temp_state();
      st.code = Some(("123456".into(), now_ms() + CODE_TTL_MS));
      let (s1, r1) = handle_pair(&mut st, br#"{"code":"000000","device":"x"}"#);
      assert_eq!(s1, 403);
      assert_eq!(r1["error"]["code"], "bad_code");
      let (s2, r2) = handle_pair(&mut st, r#"{"code":"123456","device":"安卓手机"}"#.as_bytes());
      assert_eq!(s2, 200);
      assert!(r2["token"].as_str().unwrap().len() == 64);
      // 用过的码作废
      let (s3, _) = handle_pair(&mut st, br#"{"code":"123456","device":"x"}"#);
      assert_eq!(s3, 400);
      // 过期
      st.code = Some(("654321".into(), now_ms() - 1));
      let (s4, r4) = handle_pair(&mut st, br#"{"code":"654321","device":"x"}"#);
      assert_eq!(s4, 410);
      assert_eq!(r4["error"]["code"], "code_expired");
    }

    #[test]
    fn push_and_pull_require_token() {
      let mut st = temp_state();
      let (s, r) = push(&mut st, "bogus", json!([]));
      assert_eq!(s, 401);
      assert_eq!(r["error"]["code"], "unauthorized");
      let (ps, _) = pull(&st, "", "since=0");
      assert_eq!(ps, 401);
      // health 不需要鉴权，这里直接测 handle 层：未知 token 推不进去
      assert!(st.store.items.is_empty());
    }

    #[test]
    fn lww_push_conflict_rules_and_accepted_ids_cover_all_acknowledged() {
      let mut st = temp_state();
      let token = pair(&mut st);
      let now = now_ms();
      let (s, r) = push(&mut st, &token, json!([
        { "coll": "todos", "id": "t1", "data": { "id": "t1", "title": "A" }, "updatedAt": now, "deleted": false },
        { "coll": "todos", "id": "bad id", "data": {}, "updatedAt": now, "deleted": false },
        { "coll": "bad coll!", "id": "x", "data": {}, "updatedAt": now, "deleted": false }
      ]));
      assert_eq!(s, 200);
      assert_eq!(r["accepted"], 1);
      assert_eq!(r["rejected"], 2);
      assert_eq!(r["acceptedIds"], json!(["todos::t1"]));
      assert_eq!(r["rejectedIds"].as_array().unwrap().len(), 2);

      // 同 stamp 同内容重试 → 幂等接受（客户端才能对账），不新增版本
      let stamp1 = st.store.items["todos::t1"].client_stamp;
      let (_, r2) = push(&mut st, &token, json!([
        { "coll": "todos", "id": "t1", "data": { "id": "t1", "title": "A" }, "updatedAt": stamp1, "deleted": false }
      ]));
      assert_eq!(r2["accepted"], 1);
      assert_eq!(r2["acceptedIds"], json!(["todos::t1"]));

      // 同 stamp 改内容 → 拒收
      let (_, r3) = push(&mut st, &token, json!([
        { "coll": "todos", "id": "t1", "data": { "id": "t1", "title": "B" }, "updatedAt": stamp1, "deleted": false }
      ]));
      assert_eq!(r3["rejected"], 1);
      assert_eq!(st.store.items["todos::t1"].data["title"], "A");

      // 更旧的 stamp → 拒收（不回退）
      let (_, r4) = push(&mut st, &token, json!([
        { "coll": "todos", "id": "t1", "data": { "id": "t1", "title": "C" }, "updatedAt": stamp1.saturating_sub(1), "deleted": false }
      ]));
      assert_eq!(r4["rejected"], 1);

      // 更新的 stamp → 接受并覆盖
      let (_, r5) = push(&mut st, &token, json!([
        { "coll": "todos", "id": "t1", "data": { "id": "t1", "title": "D" }, "updatedAt": stamp1 + 5, "deleted": false }
      ]));
      assert_eq!(r5["accepted"], 1);
      assert_eq!(st.store.items["todos::t1"].data["title"], "D");
    }

    #[test]
    fn pull_since_and_compound_cursor_page_without_loss_or_duplicates() {
      let mut st = temp_state();
      let token = pair(&mut st);
      let now = now_ms();
      // 第 1 轮：推 3 条
      push(&mut st, &token, json!([
        { "coll": "todos", "id": "a", "data": { "id": "a" }, "updatedAt": now, "deleted": false },
        { "coll": "todos", "id": "b", "data": { "id": "b" }, "updatedAt": now, "deleted": false },
        { "coll": "todos", "id": "c", "data": { "id": "c" }, "updatedAt": now, "deleted": false }
      ]));
      let (_, all) = pull(&st, &token, "since=0&limit=100");
      assert_eq!(all["items"].as_array().unwrap().len(), 3);
      assert_eq!(all["hasMore"], false);
      let high = all["serverTime"].as_u64().unwrap();

      // 再来一条（墓碑）并分页 limit=2 翻两页
      push(&mut st, &token, json!([
        { "coll": "todos", "id": "b", "data": {}, "updatedAt": now + 10, "deleted": true }
      ]));
      // 服务端按「coll::id」只存每个条目的最新状态（不是操作流水）：b 的旧版本已被墓碑覆盖，全量只剩 a、c、b墓碑 三条
      let (_, p1) = pull(&st, &token, "since=0&limit=2");
      assert_eq!(p1["items"].as_array().unwrap().len(), 2);
      assert_eq!(p1["hasMore"], true);
      let q = format!("since=0&limit=2&pageSince={}&afterSeq={}", p1["lastUpdatedAt"].as_u64().unwrap(), p1["lastSeq"].as_u64().unwrap());
      let (_, p2) = pull(&st, &token, &q);
      let ids: Vec<String> = p2["items"].as_array().unwrap().iter().map(|it| format!("{}::{}", it["coll"].as_str().unwrap(), it["id"].as_str().unwrap())).collect();
      // 墓碑（后推）必然排在最后，第二页只接着吐它，不重不漏
      assert_eq!(ids, vec!["todos::b".to_string()]);
      assert_eq!(p2["hasMore"], false);
      assert!(p2["items"].as_array().unwrap()[0]["deleted"].as_bool().unwrap());

      // 用高水位 since 拉增量：只剩新墓碑那条（旧版本号 <= high 的不再返回）
      let (_, inc) = pull(&st, &token, &format!("since={high}&limit=100"));
      let inc_item = &inc["items"].as_array().unwrap()[0];
      assert_eq!(inc_item["id"], "b");
      assert_eq!(inc_item["deleted"], true);
      assert_eq!(inc["items"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn future_client_clock_is_clamped() {
      let mut st = temp_state();
      let token = pair(&mut st);
      let far = now_ms() + 10_000_000;
      push(&mut st, &token, json!([
        { "coll": "todos", "id": "f", "data": { "id": "f" }, "updatedAt": far, "deleted": false }
      ]));
      let stored = st.store.items["todos::f"].client_stamp;
      assert!(stored <= now_ms() + 60_000 + 50);
    }
  }
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
mod desktop {
  use serde_json::Value;
  pub fn start(_dir: std::path::PathBuf) {}
  pub fn info() -> Result<Value, String> { Err("局域网同步服务端仅桌面端支持；手机请填电脑上显示的地址和配对码".into()) }
  pub fn new_code() -> Result<Value, String> { Err("局域网同步服务端仅桌面端支持；手机请填电脑上显示的地址和配对码".into()) }
  pub fn pair_self() -> Result<Value, String> { Err("仅桌面端支持本机绑定".into()) }
}

pub use desktop::start as lan_sync_start;
pub use desktop::info as lan_sync_info_inner;
pub use desktop::new_code as lan_sync_new_code_inner;
pub use desktop::pair_self as lan_sync_pair_self_inner;
import { useState } from 'react'
import { ChevronLeft, ShieldCheck, BookOpen, PlayCircle } from 'lucide-react'
import { openExternal } from './lib/links'
import './Privacy.css'

/**
 * 隐私政策与使用说明。
 *
 * 参考微信隐私保护指引的「说清楚、不绕弯」写法，只保留U资料真实存在的场景：
 * 本地功能不强制登录，只有用户主动注册邮箱账号才启用云同步；崩溃日志默认自动上报，可在设置里关闭。
 *
 * 1.0.90 起这两个正文也直接内嵌在设置页的折叠板块里（PrivacyBody / GuideBody），
 * 独立页 PrivacyPage 仍保留，供底部导航等旧入口使用。
 */

const CONTACT_EMAIL = '1562602410@qq.com'
const CONTACT_WECHAT_OFFICIAL = '狮山百事通'
const CONTACT_REPO = 'github.com/yangzhisheng594-ux/Uziliao'
const CONTACT_DATE = '2026-12-28'

/** 「一分钟上手」视频占位：先用抖音首页顶着，换成真实教学视频后只改这一行。 */
const GUIDE_VIDEO_URL = 'https://www.douyin.com/'

export function PrivacyPage({ onBack }: { onBack: () => void }) {
  return <section className="privacy-page">
    <div className="privacy-head">
      <button type="button" className="icon-button" aria-label="返回" onClick={onBack}><ChevronLeft size={20} /></button>
      <b>隐私政策与使用说明</b>
      <span />
    </div>
    <div className="privacy-inline">
      <PrivacyBody />
      <GuideBody />
    </div>
  </section>
}

export function PrivacyBody() {
  return <div className="privacy-body">
    <div className="privacy-hero">
      <ShieldCheck size={24} />
      <div>
        <b>一句话看懂</b>
        <p>资料库资料、录音笔记默认只保存在这台手机本地；只有你自己主动注册云账号并开启云同步时，待办、考试、记账、截止日、笔记才会同步到你自己的云端账号。</p>
      </div>
    </div>

    <div className="privacy-section">
      <h2>一、谁在提供服务</h2>
      <p>U资料（安卓包名 com.udata.study）由友友校园·杨志胜个人开发维护。</p>
      <p>联系渠道：微信公众号「{CONTACT_WECHAT_OFFICIAL}」、邮箱 {CONTACT_EMAIL}、代码仓库 {CONTACT_REPO}。</p>
    </div>

    <div className="privacy-section">
      <h2>二、处理哪些信息</h2>
      <p>只处理你主动放进来的内容，目的就是让你能读、能听、能复习：</p>
      <ul>
        <li><b>资料文件</b>：你通过系统选择器、手机文档列表或微信/QQ 分享导入的 PDF、Word、PPT、图片、文本等。</li>
        <li><b>录音与转写</b>：你在录音页录下的音频，以及本机语音识别生成的文字。</li>
        <li><b>学习记录</b>：书架分类、阅读进度、笔记、真题作答、错题和收藏。</li>
        <li><b>云账号（可选）</b>：你主动注册时提供的邮箱、昵称和密码加密摘要；用于登录与跨设备同步，不注册不收集。验证邮箱或重置密码时，会向该邮箱发送 6 位验证码，10 分钟内有效。</li>
        <li><b>云同步数据（可选）</b>：登录后同步的待办、考试、记账、截止日、笔记。</li>
        <li><b>资料共享（可选）</b>：你主动在「设置 → 资料共享（轻量上传）」提交的文件、标题和备注；审核通过后会公开展示，不主动上传就不会收集。</li>
        <li><b>崩溃诊断（默认开启）</b>：应用报错或闪退时的错误信息、堆栈、版本号、设备与系统、出错页面；不含资料、笔记、录音内容和账号密码，可在「设置 → 隐私与政策 → 诊断日志」关闭。</li>
      </ul>
      <p>资料、录音和本地学习记录默认只写入应用私有目录，其他应用读不到；未登录云账号时不会自动上传到开发者服务器。</p>
    </div>

    <div className="privacy-section">
      <h2>三、系统权限</h2>
      <ul>
        <li><b>文件选择</b>：只读取你在系统选择器里点中的文件。</li>
        <li><b>所有文件访问权限</b>：只有你手动开启后，才会扫描手机里的文档，仅读取文件名、路径、大小和修改时间，用于「手机里的文档 / 最近文件」，不读文件内容、不上传。可随时在系统设置关闭。</li>
        <li><b>麦克风</b>：只在录音页使用；不录音时不采集声音。</li>
        <li><b>显示在其他应用上层</b>：只在开启悬浮字幕后使用。</li>
        <li><b>通知</b>：用于显示录音进行中，提醒你麦克风正在工作。</li>
        <li><b>忽略电池优化</b>：只在你要锁屏继续录音时，由你确认后跳转系统设置。</li>
      </ul>
      <p>以上权限都可以在系统设置里随时关闭，关掉只影响对应功能。</p>
    </div>

    <div className="privacy-section">
      <h2>四、存储、删除与备份</h2>
      <p>资料、录音、笔记和作答记录存放在应用私有目录；删除某条内容、清空「最近删除」或卸载应用后，对应数据会从本机删除。</p>
      <p>U资料支持可选的云同步：不注册也能用全部本地功能；只有你主动注册邮箱账号后才开启，登录后默认自动同步，也可手动同步或退出登录。云同步只上传待办、考试、记账、截止日和笔记，不包含资料文件、录音或音频。若你主动使用「资料共享（轻量上传）」，提交的文件、标题和备注会存到云端并进入人工审核，审核通过后公开展示；你可以随时要求删除自己上传的内容。</p>
      <p>你可以在「设置 → 云同步」里随时注销云账号，注销会永久删除云端账号、云端同步数据、上传记录和登录会话，无法恢复；本机数据不受影响。换手机或卸载前，重要文件请先在应用内导出或另存。</p>
    </div>

    <div className="privacy-section">
      <h2>五、对外提供与第三方</h2>
      <p>U资料不向任何第三方出售、出租或共享你的资料、录音、笔记和作答记录，也不含广告 SDK、统计埋点和用户画像。云账号与云同步数据存放在 Cloudflare 提供的云服务上（Worker + D1 数据库），服务器位于境外可用区；不使用云账号则不产生这类数据。验证邮箱和重置密码的验证码邮件通过 QQ 邮箱 SMTP 发送给收件邮箱，只包含验证码和说明。为防数据丢失，D1 数据库每日自动备份一份 JSON 到开发者的 GitHub 私有仓库，仅开发者可访问，不对外公开。</p>
      <p>「检查更新」以及启动时的版本检查会向 GitHub 请求公开的版本信息，请求里只有版本查询，不包含你的文件、笔记、录音或账号；断网或请求失败不影响离线使用。</p>
      <p>应用发生闪退或脚本崩溃时，默认会把崩溃类型、版本号、设备与系统、出错页面、错误信息和堆栈等技术信息发送到开发者的云上报接口，并由企业微信群机器人转发给开发者，用于尽快定位和修复；同一错误 10 分钟内只提醒一次。不包含你的资料文件、笔记内容、录音或账号密码。可在「设置 → 隐私与政策 → 诊断日志」关闭自动上报；关闭后仍保留本机诊断日志，方便你手动复制反馈。</p>
      <p>你主动点「用其他应用打开」「上传」或「分享」时，文件会交给你选择的那个应用或服务器，后续处理受对方的隐私规则约束。</p>
    </div>

    <div className="privacy-section">
      <h2>六、你的权利</h2>
      <ul>
        <li><b>查看和导出</b>：在应用内打开、导出资料和笔记。</li>
        <li><b>修改</b>：重命名资料、编辑笔记和书架分类。</li>
        <li><b>删除</b>：删除单条内容，或清空「最近删除」。</li>
        <li><b>撤回权限</b>：在系统设置里关闭麦克风、文件、悬浮窗、通知权限。</li>
        <li><b>关闭自动上报</b>：在「设置 → 隐私与政策 → 诊断日志」关闭崩溃日志自动上报。</li>
        <li><b>注销云账号</b>：在「设置 → 云同步」里随时注销，云端账号与同步数据会永久删除；已通过审核的公开发布资料需联系开发者下架。</li>
        <li><b>联系我们</b>：通过上面的公众号或邮箱提出查阅、删除等问题，15 个工作日内答复。</li>
      </ul>
    </div>

    <div className="privacy-section">
      <h2>七、未成年人、变更与生效</h2>
      <p>U资料面向高等院校在校学生，不面向未满十四周岁的未成年人，也不主动收集未成年人信息。</p>
      <p>后续新增会改变数据处理方式的功能，会在版本更新说明和本政策里写清楚，并重新征得你同意。</p>
      <p>本政策自 {CONTACT_DATE} 起生效，适用于U资料 1.0 及以后版本。</p>
    </div>
  </div>
}

export function GuideBody() {
  // 打不开浏览器时不用原生 alert（安卓上顶着「127.0.0.1 说…」），在按钮下面直接给可复制的链接
  const [videoFail, setVideoFail] = useState(false)
  return <div className="privacy-body">
    <div className="privacy-hero">
      <BookOpen size={24} />
      <div>
        <b>一分钟上手</b>
        <p>U资料把「导入资料、阅读、录音转写、真题复习」放在四个底部入口里，打开就能用。</p>
        {/* 视频占位：点了直接跳抖音，后面换成真实的一分钟教学视频 */}
        <button type="button" className="privacy-video" onClick={() => { setVideoFail(!openExternal(GUIDE_VIDEO_URL)) }}>
          <PlayCircle size={16} />看一分钟视频
        </button>
        {videoFail && <p className="privacy-video-fail">没能在浏览器打开，复制链接到浏览器：<br />{GUIDE_VIDEO_URL}</p>}
      </div>
    </div>

    <div className="privacy-section">
      <h2>一、导入资料</h2>
      <div className="guide-step"><i>1</i><div><b>点顶部「导入资料」</b><p>选「最近的文件」或按类型选，可多选。</p></div></div>
      <div className="guide-step"><i>2</i><div><b>从微信 / QQ 导入</b><p>聊天里长按文件 → 其他应用打开 → U资料。</p></div></div>
      <div className="guide-step"><i>3</i><div><b>手机里的文档</b><p>开「所有文件访问权限」能直接浏览手机文档；不开也能用系统选择器。</p></div></div>
    </div>

    <div className="privacy-section">
      <h2>二、阅读</h2>
      <ul>
        <li>点书架上的资料卡片打开；阅读位置和进度会自动保存。</li>
        <li>支持 PDF、Word、PPT、图片、纯文本等常见格式；打不开时可以点「用其他应用打开」交给 WPS。</li>
        <li>阅读页可以写笔记、看目录、标记读完；长按卡片可以重命名、收藏、置顶、多选或删除。</li>
      </ul>
    </div>

    <div className="privacy-section">
      <h2>三、录音与转写</h2>
      <ul>
        <li>第一次录音会申请麦克风权限；语音识别在本机完成，不联网也能用。</li>
        <li>录音中可以标记重点；结束后自动生成记录，可回看和导出文字。</li>
        <li>悬浮字幕需要「显示在其他应用上层」权限，适合边听课边看字幕。</li>
      </ul>
    </div>

    <div className="privacy-section">
      <h2>四、课表与真题</h2>
      <ul>
        <li>课表支持手动添课和 .ics 导入，周次、时间、地点都能改。</li>
        <li>真题按科目选套题作答，提交后看分数和解析；错题会自动进错题本。</li>
        <li>真题原卷体积大，应用内保留题目和解析，需要原卷时再跳网盘。</li>
      </ul>
    </div>

    <div className="privacy-section">
      <h2>五、数据与备份</h2>
      <p>所有数据默认只在本机。登录云账号后，笔记、待办、考试、记账和截止日会自动同步；资料文件和录音默认仍只在本机，除非你在「设置 → 资料共享（轻量上传）」里主动提交文件审核。换手机、刷机或卸载前，请先把重要资料导出；未登录云账号时卸载后本机数据会一起删除，开发者无法远程恢复。</p>
    </div>

    <div className="privacy-section">
      <h2>六、常见问题</h2>
      <ul>
        <li><b>点导入没反应</b>：先确认系统权限没被关掉；仍无反应就重启应用再试。</li>
        <li><b>文件打不开</b>：确认文件完整；加密 PDF 需要密码；也可以点「用其他应用打开」交给 WPS。</li>
        <li><b>录音没声音</b>：检查麦克风权限，确认没有被其他应用占用。</li>
        <li><b>悬浮字幕不显示</b>：去系统设置打开「显示在其他应用上层」权限。</li>
      </ul>
    </div>

    <div className="privacy-section">
      <h2>七、技术支持</h2>
      <p>遇到问题，可以在微信公众号「{CONTACT_WECHAT_OFFICIAL}」留言，或发邮件到 {CONTACT_EMAIL}。</p>
    </div>
  </div>
}


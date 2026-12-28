/** 点到还没做的功能时给一句准话，别让用户以为坏了。不依赖 React 状态，哪都能调。 */
export function showComingSoon(text = '尚未开发，敬请期待') {
  document.querySelector('.zlk-coming-toast')?.remove()
  const toast = document.createElement('div')
  toast.className = 'zlk-coming-toast'
  toast.setAttribute('role', 'status')
  toast.textContent = text
  document.body.append(toast)
  window.setTimeout(() => toast.remove(), 1800)
}

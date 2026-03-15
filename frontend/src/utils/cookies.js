/** Obtém valor de um cookie por nome */
export function getCookie(name) {
  if (!document.cookie || document.cookie === '') return null;
  const match = document.cookie.match(new RegExp('(^|;\\s*)' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[2].trim()) : null;
}

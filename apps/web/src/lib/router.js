/**
 * 极简 hash 路由。
 *
 * 用 hash 而不是 History API，是因为前端由 FastAPI 的 StaticFiles 直接托管，
 * 没有服务端重写规则；hash 刷新永远不会 404。
 */

const routes = new Map();
let fallbackId = 'chat';
let onChange = null;

export function defineRoute(id, handler) {
  routes.set(id, handler);
}

export function setFallback(id) {
  fallbackId = id;
}

export function currentRoute() {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  const id = raw.split('/')[0];
  return routes.has(id) ? id : fallbackId;
}

/**
 * 取路由的第二段参数，支持 `#/home/<会话id>` 这样的深链接。
 * 用于直接打开某个历史会话，也方便自动化截图验证。
 */
export function currentParam() {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  const parts = raw.split('/');
  return parts[1] ? decodeURIComponent(parts[1]) : null;
}

export function go(id, { replace = false } = {}) {
  const target = `#/${id}`;
  if (window.location.hash === target) {
    onChange?.(id);
    return;
  }
  if (replace) {
    window.location.replace(target);
  } else {
    window.location.hash = target;
  }
}

export function startRouter(handler) {
  onChange = handler;
  window.addEventListener('hashchange', () => onChange?.(currentRoute()));
  if (!window.location.hash) {
    go(fallbackId, { replace: true });
  }
  onChange(currentRoute());
}

export function routeHandler(id) {
  return routes.get(id);
}

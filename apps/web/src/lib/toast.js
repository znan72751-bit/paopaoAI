/** 轻量提示条。 */

const stack = document.getElementById('toasts');

export function toast(message, { type = 'info', duration = 4200 } = {}) {
  if (!stack) return;
  const node = document.createElement('div');
  node.className = `toast${type === 'error' ? ' toast--err' : ''}`;
  node.textContent = message;
  stack.appendChild(node);
  window.setTimeout(() => node.remove(), duration);
}

export const toastError = (message) => toast(message, { type: 'error', duration: 6500 });

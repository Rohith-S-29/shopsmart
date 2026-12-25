if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => console.log('SW failed', err));
  });
}

(function () {
  const bar = document.createElement('div');
  bar.textContent = 'You are offline. Saving bills and loading data needs internet.';
  bar.style.cssText = 'display:none;position:fixed;bottom:0;left:0;right:0;background:#b3261e;color:#fff;text-align:center;padding:8px;font:14px Arial,sans-serif;z-index:9999';
  document.addEventListener('DOMContentLoaded', () => {
    document.body.appendChild(bar);
    if (!navigator.onLine) bar.style.display = 'block';
  });
  window.addEventListener('offline', () => { bar.style.display = 'block'; });
  window.addEventListener('online', () => { bar.style.display = 'none'; });
})();
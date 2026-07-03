// External libraries used for optional display features are loaded lazily.
export const injectScript = (src) => new Promise((resolve, reject) => {
  const existing = document.querySelector(`script[src="${src}"]`);
  if (existing?.dataset.loaded === 'true') return resolve();
  if (existing) existing.remove();

  const script = document.createElement('script');
  script.src = src;
  script.onload = () => {
    script.dataset.loaded = 'true';
    resolve();
  };
  script.onerror = () => {
    script.remove();
    reject(new Error(`无法下载脚本: ${src}`));
  };
  document.head.appendChild(script);
});

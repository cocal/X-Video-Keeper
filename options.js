/* global browser */
const directDownload = document.getElementById('directDownload');
const status = document.getElementById('status');

browser.storage.local.get({ directDownload: true }).then(settings => {
  directDownload.checked = settings.directDownload !== false;
});

directDownload.addEventListener('change', async () => {
  await browser.storage.local.set({ directDownload: directDownload.checked });
  status.textContent = directDownload.checked
    ? '已设置为直接保存到 Firefox 默认目录'
    : '已设置为每次弹出目录选择框';
  window.setTimeout(() => { status.textContent = ''; }, 2400);
});

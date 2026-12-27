/* global browser */
const mediaByTab = new Map();
const downloadTabs = new Map();
let directDownload = true;
browser.storage.local.get({ directDownload: true }).then(settings => {
  directDownload = settings.directDownload !== false;
});
browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes.directDownload) {
    directDownload = changes.directDownload.newValue !== false;
  }
});
browser.webRequest.onBeforeRequest.addListener(details => {
  const url = details.url;
  if (details.tabId >= 0 && /video\.twimg\.com/i.test(url) && /\.mp4(?:$|[?#])/i.test(url)) mediaByTab.set(details.tabId, url);
}, { urls: ['*://*.twimg.com/*'] });
browser.tabs.onRemoved.addListener(tabId => mediaByTab.delete(tabId));
browser.downloads.onChanged.addListener(change => {
  const state = change.state?.current;
  if (state !== 'complete' && state !== 'interrupted') return;
  const tabId = downloadTabs.get(change.id);
  downloadTabs.delete(change.id);
  if (tabId === undefined) return;
  browser.tabs.sendMessage(tabId, {
    type: 'download-state',
    downloadId: change.id,
    state
  }).catch(() => {});
});
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (message?.type === 'get-variants' && message.tweetId) {
    fetch(`https://api.fxtwitter.com/status/${encodeURIComponent(message.tweetId)}`, {
      headers: { Accept: 'application/json' }
    })
      .then(response => { if (!response.ok) throw new Error(`视频元数据接口 HTTP ${response.status}`); return response.json(); })
      .then(data => {
        const media = data?.tweet?.media?.all || [];
        const variants = media.flatMap(item => [
          ...(item.variants || []),
          ...(item.formats || []).map(format => ({ url: format.url, bitrate: format.bitrate, content_type: format.container === 'mp4' ? 'video/mp4' : '' }))
        ]);
        return variants
          .filter(variant => variant.content_type === 'video/mp4' && variant.url)
          .map(variant => ({ url: variant.url, bitrate: variant.bitrate || 0 }))
          .sort((a, b) => b.bitrate - a.bitrate);
      })
      .then(sendResponse)
      .catch(error => { console.error('video metadata request failed', error); sendResponse([]); });
    return true;
  }
  if (message?.type === 'get-media-url') return mediaByTab.get(tabId) || '';
  if (message?.type === 'download-video') {
    const url = message.url || mediaByTab.get(tabId);
    if (!url || url.startsWith('blob:') || /\.m4s(?:$|[?#])/i.test(url)) {
      sendResponse({ ok: false, error: '没有可下载的 MP4 视频源' });
      return;
    }
    const raw = Array.from(String(message.filename || 'x-video')).slice(0, 20).join('');
    const name = raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim() || 'x-video';
    browser.downloads.download({ url, filename: `${name}.mp4`, saveAs: !directDownload })
      .then(downloadId => {
        if (tabId !== undefined) downloadTabs.set(downloadId, tabId);
        sendResponse({ ok: true, downloadId });
      })
      .catch(error => sendResponse({ ok: false, error: error.message || 'Firefox 拒绝了下载请求' }));
    return true;
  }
});

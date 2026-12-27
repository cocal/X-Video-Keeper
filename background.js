/* global browser */
const mediaByTab = new Map();
const downloadTabs = new Map();
const finishedDownloads = new Map();
const pendingBrowserDownloads = new Map();
const downloadTabStorageKey = downloadId => `xvk-download-tab-${downloadId}`;
const readApi = async url => {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`视频元数据接口 HTTP ${response.status}`);
  return response.json();
};
const isMp4Url = url => typeof url === 'string' && /\.mp4(?:$|[?#])/i.test(url);
const isUnsupportedStream = url => /(?:\.m3u8|\.m4s)(?:$|[?#])/i.test(url);
const sanitizeFilename = value => {
  const raw = Array.from(String(value || 'x-video')).slice(0, 20).join('');
  return raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim() || 'x-video';
};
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
browser.webRequest.onHeadersReceived.addListener(details => {
  const pending = pendingBrowserDownloads.get(details.url);
  if (!pending) return undefined;
  if (pending.expiresAt < Date.now()) {
    pendingBrowserDownloads.delete(pending.url);
    return undefined;
  }
  const headers = (details.responseHeaders || [])
    .filter(header => header.name.toLowerCase() !== 'content-disposition');
  headers.push({
    name: 'Content-Disposition',
    value: `attachment; filename="x-video.mp4"; filename*=UTF-8''${encodeURIComponent(pending.filename)}.mp4`
  });
  return { responseHeaders: headers };
}, { urls: ['*://*.twimg.com/*'], types: ['main_frame', 'sub_frame', 'media'] }, ['blocking', 'responseHeaders']);
browser.tabs.onRemoved.addListener(tabId => mediaByTab.delete(tabId));
browser.downloads.onChanged.addListener(async change => {
  const state = change.state?.current;
  if (state !== 'complete' && state !== 'interrupted') return;
  const tabId = downloadTabs.get(change.id);
  downloadTabs.delete(change.id);
  if (tabId !== undefined) {
    browser.storage.local.remove(downloadTabStorageKey(change.id)).catch(() => {});
  } else {
    let storedTabId;
    try {
      const stored = await browser.storage.local.get(downloadTabStorageKey(change.id));
      storedTabId = stored[downloadTabStorageKey(change.id)];
      if (storedTabId !== undefined) downloadTabs.delete(change.id);
      browser.storage.local.remove(downloadTabStorageKey(change.id)).catch(() => {});
    } catch (error) {
      console.error('download state lookup failed', error);
    }
    if (storedTabId !== undefined) {
      browser.tabs.sendMessage(storedTabId, {
        type: 'download-state',
        downloadId: change.id,
        state
      }).catch(() => {});
      return;
    }
    finishedDownloads.set(change.id, state);
    if (finishedDownloads.size > 32) finishedDownloads.delete(finishedDownloads.keys().next().value);
    return;
  }
  browser.tabs.sendMessage(tabId, {
    type: 'download-state',
    downloadId: change.id,
    state
  }).catch(() => {});
});
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (message?.type === 'get-variants' && message.tweetId) {
    const username = message.username ? encodeURIComponent(message.username) : 'i';
    readApi(`https://api.fxtwitter.com/${username}/status/${encodeURIComponent(message.tweetId)}`)
      .then(data => {
        const media = data?.tweet?.media?.all || data?.media_extended || [];
        const variants = media.flatMap(item => [
          ...(item.variants || []),
          ...(item.type === 'video' && item.url ? [{ url: item.url, bitrate: item.bitrate || 0, content_type: 'video/mp4' }] : []),
          ...(item.formats || []).map(format => ({ url: format.url, bitrate: format.bitrate, content_type: format.container === 'mp4' ? 'video/mp4' : '' }))
        ]);
        const filteredVariants = [...variants, ...(data?.mediaURLs || [])
          .filter(isMp4Url)
          .map(url => ({ url, bitrate: 0, content_type: 'video/mp4' }))]
          .filter(variant => variant.url && !isUnsupportedStream(variant.url)
            && (variant.content_type === 'video/mp4' || isMp4Url(variant.url)))
          .map(variant => ({ url: variant.url, bitrate: variant.bitrate || 0 }))
          .sort((a, b) => b.bitrate - a.bitrate);
        return { variants: filteredVariants, text: data?.tweet?.text || '' };
      })
      .then(sendResponse)
      .catch(error => { console.error('video metadata request failed', error); sendResponse({ variants: [], text: '' }); });
    return true;
  }
  if (message?.type === 'get-media-url') return mediaByTab.get(tabId) || '';
  if (message?.type === 'prepare-browser-download' && message.url) {
    pendingBrowserDownloads.set(message.url, {
      url: message.url,
      filename: sanitizeFilename(message.filename),
      expiresAt: Date.now() + 30000
    });
    sendResponse({ ok: true });
    return;
  }
  if (message?.type === 'download-video') {
    const url = message.url || mediaByTab.get(tabId);
    if (!url || url.startsWith('blob:') || isUnsupportedStream(url)) {
      sendResponse({ ok: false, error: '没有可下载的 MP4 视频源' });
      return;
    }
    const name = sanitizeFilename(message.filename);
    browser.downloads.download({ url, filename: `${name}.mp4`, saveAs: !directDownload })
      .then(async downloadId => {
        if (tabId !== undefined) {
          await browser.storage.local.set({ [downloadTabStorageKey(downloadId)]: tabId }).catch(() => {});
          downloadTabs.set(downloadId, tabId);
          const finishedState = finishedDownloads.get(downloadId);
          if (finishedState) {
            finishedDownloads.delete(downloadId);
            browser.tabs.sendMessage(tabId, {
              type: 'download-state',
              downloadId,
              state: finishedState
            }).catch(() => {});
          }
          sendResponse({ ok: true, downloadId, state: finishedState });
          return;
        }
        sendResponse({ ok: true, downloadId });
      })
      .catch(error => sendResponse({ ok: false, error: error.message || 'Firefox 拒绝了下载请求' }));
    return true;
  }
});

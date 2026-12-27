/* global browser */
(() => {
  document.getElementById('xvd-download')?.remove();
  document.querySelectorAll('.xvk-search-download').forEach(searchButton => searchButton.remove());
  const seen = new WeakSet();
  const button = document.createElement('button');
  button.id = 'xvd-download';
  button.type = 'button';
  const downloadIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v11m0 0 4-4m-4 4-4-4M5 19h14"/></svg>';
  const loadingIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9"/></svg>';
  const completeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';
  button.innerHTML = downloadIcon;
  button.title = '下载当前视频';
  button.setAttribute('aria-label', '下载当前视频');
  button.hidden = true;
  document.body.appendChild(button);

  let currentVideo = null;
  let downloadInProgress = false;
  let activeDownloadId = null;
  const mediaSearchButtons = new Map();
  const mediaSearchDownloadIds = new Map();
  const isMediaSearchPage = () => window.location.pathname === '/search';
  const isAndroid = /Android/i.test(navigator.userAgent);
  const isMobile = isAndroid || window.innerWidth <= 600;
  const minimumVideoWidth = isMobile ? 90 : 120;
  const minimumVideoHeight = 80;
  const buttonSize = 34;
  const viewportPadding = 8;
  const getViewportMetrics = () => ({
    width: window.visualViewport?.width || window.innerWidth,
    height: window.visualViewport?.height || window.innerHeight,
    offsetLeft: window.visualViewport?.offsetLeft || 0,
    offsetTop: window.visualViewport?.offsetTop || 0
  });
  const chooseUrl = (video) => video?.currentSrc || video?.src || video?.querySelector('source')?.src || '';
  const normalizeMetadata = result => Array.isArray(result)
    ? { variants: result, text: '' }
    : { variants: result?.variants || [], text: result?.text || '' };
  const triggerBrowserDownload = async (url, filename) => {
    await browser.runtime.sendMessage({ type: 'prepare-browser-download', url, filename }).catch(() => {});
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.mp4`;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      link.remove();
    }, 60000);
  };
  const requestDownload = async (url, filename) => {
    if (isAndroid) {
      await triggerBrowserDownload(url, filename);
      return { ok: true, browserDownload: true };
    }
    return Promise.race([
      browser.runtime.sendMessage({ type: 'download-video', url, filename }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Firefox 下载任务创建超时')), 20000))
    ]);
  };
  const getVideoMetrics = video => {
    const rect = video.getBoundingClientRect();
    const style = getComputedStyle(video);
    const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
    const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    const visibleArea = visibleWidth * visibleHeight;
    const area = Math.max(1, rect.width * rect.height);
    return {
      video,
      rect,
      visibleArea,
      visibleRatio: visibleArea / area,
      isPlaying: !video.paused && !video.ended && video.readyState > 0,
      isUsable: style.display !== 'none' && style.visibility !== 'hidden'
        && rect.width >= minimumVideoWidth && rect.height >= minimumVideoHeight
        && visibleArea > 0
    };
  };
  const findCurrentVideo = () => {
    const metrics = [...document.querySelectorAll('video')]
      .map(getVideoMetrics)
      .filter(item => item.isUsable);
    if (!metrics.length) return null;

    const fullscreenVideo = metrics.find(item => document.fullscreenElement?.contains(item.video));
    if (fullscreenVideo) return fullscreenVideo.video;

    const playing = metrics.filter(item => item.isPlaying);
    const candidates = playing.length ? playing : metrics;
    const current = candidates.find(item => item.video === currentVideo && item.visibleRatio >= 0.18);
    if (current) return current.video;

    return candidates
      .sort((a, b) => {
        const playingDifference = Number(b.isPlaying) - Number(a.isPlaying);
        if (playingDifference) return playingDifference;
        return b.visibleArea - a.visibleArea;
      })[0].video;
  };
  const getTweetIdFromLink = link => link.href.match(/\/status\/(\d+)(?:\/video\/|\/media\/|[/?#]|$)/)?.[1] || '';
  const getTweetAuthorFromLink = link => link.href.match(/\/([^/?#]+)\/status\/\d+/)?.[1] || '';
  const linkHasVideo = link => {
    if (/\/status\/\d+\/video\//.test(link.href)) return true;
    let card = link;
    for (let level = 0; card && level < 2; level += 1, card = card.parentElement) {
      if (card.querySelector('video, [data-testid*="videoPlayer"], [aria-label*="video" i]')) return true;
      const text = card.innerText || '';
      if (text.length < 250 && /\b\d{1,2}:\d{2}\b/.test(text)) return true;
    }
    return false;
  };
  const downloadFromMediaSearch = async (link, searchButton) => {
    if (searchButton.dataset.state === 'downloading') return;

    const tweetId = getTweetIdFromLink(link);
    const tweetAuthor = getTweetAuthorFromLink(link);
    if (!tweetId) return;

    searchButton.dataset.state = 'downloading';
    searchButton.innerHTML = loadingIcon;
    searchButton.title = '正在准备下载';
    searchButton.setAttribute('aria-label', searchButton.title);

    const card = link.closest('article') || link.closest('[data-testid="cellInnerDiv"]') || link.parentElement;
    const fallbackUrl = chooseUrl(card?.querySelector('video'));
    let tweetText = card?.querySelector('[data-testid="tweetText"]')?.innerText || '';

    try {
      let variants = [];
      try {
        const metadata = normalizeMetadata(await Promise.race([
          browser.runtime.sendMessage({ type: 'get-variants', tweetId, username: tweetAuthor }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('视频源请求超时')), 12000))
        ]));
        variants = metadata.variants;
        tweetText = tweetText || metadata.text;
      } catch (error) {
        if (!fallbackUrl) throw error;
      }
      const downloadUrl = variants?.[0]?.url || fallbackUrl;
      if (!downloadUrl || /^(blob:|.*\.m3u8(?:$|[?#]))/i.test(downloadUrl) || /\.m4s(?:$|[?#])/i.test(downloadUrl)) {
        throw new Error('没有找到 MP4 视频源');
      }
      const description = tweetText || 'x-video';
      const filename = Array.from(description.replace(/\s+/g, ' ').trim()).slice(0, 20).join('') || 'x-video';

      const result = await requestDownload(downloadUrl, filename);
      if (!result?.ok) throw new Error(result?.error || 'Firefox 没有创建下载任务');
      if (searchButton.dataset.tweetId === tweetId) {
        if (result.browserDownload) {
          searchButton.dataset.state = 'complete';
          searchButton.innerHTML = completeIcon;
          searchButton.title = '已交给 Firefox 下载';
          searchButton.setAttribute('aria-label', searchButton.title);
          setTimeout(() => {
            if (searchButton.dataset.tweetId !== tweetId) return;
            searchButton.dataset.state = '';
            searchButton.innerHTML = downloadIcon;
            searchButton.title = '保存此视频';
            searchButton.setAttribute('aria-label', searchButton.title);
          }, 2500);
          return;
        }
        mediaSearchDownloadIds.set(result.downloadId, { button: searchButton, tweetId });
        if (result.state) {
          handleDownloadState({ type: 'download-state', downloadId: result.downloadId, state: result.state });
        } else {
          searchButton.title = `正在下载：${filename}`;
          searchButton.setAttribute('aria-label', searchButton.title);
        }
      }
    } catch (error) {
      if (searchButton.dataset.tweetId !== tweetId) return;
      searchButton.dataset.state = 'error';
      searchButton.innerHTML = downloadIcon;
      searchButton.title = error.message || '下载失败';
      searchButton.setAttribute('aria-label', searchButton.title);
      setTimeout(() => {
        if (searchButton.dataset.tweetId !== tweetId) return;
        searchButton.dataset.state = '';
        searchButton.title = '保存此视频';
        searchButton.setAttribute('aria-label', searchButton.title);
      }, 5000);
    }
  };
  const refreshMediaSearchButtons = () => {
    const linksByTweetId = new Map();
    if (isMediaSearchPage()) {
      for (const link of document.querySelectorAll('a[href*="/status/"]')) {
        const tweetId = getTweetIdFromLink(link);
        if (!tweetId || !linkHasVideo(link)) continue;
        const existing = linksByTweetId.get(tweetId);
        const linkHasVideoPath = /\/status\/\d+\/video\//.test(link.href);
        const existingHasVideoPath = existing && /\/status\/\d+\/video\//.test(existing.href);
        const rect = link.getBoundingClientRect();
        const existingRect = existing?.getBoundingClientRect();
        const linkArea = rect.width * rect.height;
        const existingArea = existingRect ? existingRect.width * existingRect.height : 0;
        if (!existing || (linkHasVideoPath && !existingHasVideoPath) || (linkHasVideoPath === existingHasVideoPath && linkArea > existingArea)) {
          linksByTweetId.set(tweetId, link);
        }
      }
    }
    const links = [...linksByTweetId.values()];
    const visibleLinks = new Set(links);

    for (const [link, searchButton] of mediaSearchButtons) {
      if (!link.isConnected || !visibleLinks.has(link)) {
        searchButton.remove();
        mediaSearchButtons.delete(link);
      }
    }

    for (const link of links) {
      let searchButton = mediaSearchButtons.get(link);
      if (!searchButton) {
        searchButton = document.createElement('button');
        searchButton.className = 'xvk-search-download';
        searchButton.type = 'button';
        searchButton.innerHTML = downloadIcon;
        searchButton.title = '保存此视频';
        searchButton.setAttribute('aria-label', searchButton.title);
        searchButton.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          downloadFromMediaSearch(link, searchButton);
        });
        document.body.appendChild(searchButton);
        mediaSearchButtons.set(link, searchButton);
      }
      const tweetId = getTweetIdFromLink(link);
      if (searchButton.dataset.tweetId !== tweetId) {
        searchButton.dataset.tweetId = tweetId;
        searchButton.dataset.state = '';
        searchButton.innerHTML = downloadIcon;
        searchButton.title = '保存此视频';
        searchButton.setAttribute('aria-label', searchButton.title);
      }

      const rect = link.getBoundingClientRect();
      const viewport = getViewportMetrics();
      const isVisible = rect.width >= minimumVideoWidth && rect.height >= minimumVideoHeight
        && rect.top >= viewport.offsetTop + viewportPadding
        && rect.bottom <= viewport.offsetTop + viewport.height - viewportPadding
        && rect.right > 0 && rect.left < window.innerWidth
        && !link.closest('[data-testid="sidebarColumn"], [aria-label*="Trending"], [aria-label*="趋势"]');
      searchButton.hidden = !isVisible;
      if (isVisible) {
        searchButton.style.left = `${Math.min(viewport.width - buttonSize - viewportPadding, rect.right - buttonSize - viewportPadding + viewport.offsetLeft)}px`;
        searchButton.style.top = `${rect.top + viewportPadding + viewport.offsetTop}px`;
      }
    }
  };
  const refresh = () => {
    currentVideo = findCurrentVideo();
    button.hidden = isMediaSearchPage() || !currentVideo;
    if (currentVideo) {
      const rect = currentVideo.getBoundingClientRect();
      const viewport = getViewportMetrics();
      const isFullscreen = Boolean(document.fullscreenElement);
      const useViewportPosition = isFullscreen || isMobile;
      button.dataset.viewport = String(useViewportPosition);
      // X 的全屏播放器右上角会固定显示更多菜单，给下载按钮留出独立区域。
      const rightInset = isFullscreen ? 112 : 12;
      const left = useViewportPosition
        ? Math.max(viewportPadding, Math.min(rect.right - buttonSize - rightInset + viewport.offsetLeft, viewport.width - buttonSize - rightInset))
        : rect.right + window.scrollX - buttonSize - 12;
      const top = useViewportPosition
        ? Math.max(viewportPadding, Math.min(viewport.height - buttonSize - viewportPadding, rect.top + 12 + viewport.offsetTop))
        : rect.top + window.scrollY + 12;
      button.style.left = `${left}px`;
      button.style.top = `${top}px`;
      button.style.right = 'auto';
      button.style.bottom = 'auto';
    }
    if (currentVideo && !seen.has(currentVideo)) {
      seen.add(currentVideo);
      ['play', 'loadedmetadata', 'durationchange', 'canplay'].forEach(e => currentVideo.addEventListener(e, refresh));
    }
    refreshMediaSearchButtons();
  };
  const setButtonState = (state, title) => {
    if (state === 'downloading') button.innerHTML = loadingIcon;
    else if (state === 'complete') button.innerHTML = completeIcon;
    else button.innerHTML = downloadIcon;
    if (state) button.dataset.state = state;
    else delete button.dataset.state;
    if (title) {
      button.title = title;
      button.setAttribute('aria-label', title);
    }
    button.setAttribute('aria-busy', state === 'downloading' ? 'true' : 'false');
  };
  const resetButton = () => {
    setButtonState(null, '下载当前视频');
  };
  const handleDownloadState = message => {
    if (message?.type !== 'download-state') return;
    const download = mediaSearchDownloadIds.get(message.downloadId);
    if (download) {
      mediaSearchDownloadIds.delete(message.downloadId);
      const { button: searchButton, tweetId } = download;
      if (searchButton.dataset.tweetId !== tweetId) return;
      searchButton.dataset.state = message.state === 'complete' ? 'complete' : 'error';
      searchButton.innerHTML = message.state === 'complete' ? completeIcon : downloadIcon;
      searchButton.title = message.state === 'complete' ? '下载完成' : '下载中断';
      searchButton.setAttribute('aria-label', searchButton.title);
      setTimeout(() => {
        if (searchButton.dataset.tweetId !== tweetId) return;
        searchButton.dataset.state = '';
        searchButton.title = '保存此视频';
        searchButton.setAttribute('aria-label', searchButton.title);
      }, 2500);
      return;
    }
    if (message.downloadId !== activeDownloadId) return;
    downloadInProgress = false;
    activeDownloadId = null;
    if (message.state === 'complete') {
      setButtonState('complete', '下载完成');
      setTimeout(() => resetButton(), 1800);
      return;
    }
    setButtonState(null, '下载中断');
    setTimeout(() => resetButton(), 3000);
  };
  const getTweetContext = video => {
    const videoRect = video?.getBoundingClientRect();
    const permalinks = [...document.querySelectorAll('a[href*="/status/"]')]
      .filter(link => /\/status\/\d+/.test(link.href))
      .map(link => ({ link, rect: link.getBoundingClientRect() }))
      .filter(item => videoRect && item.rect.height > 0)
      .sort((a, b) => Math.abs(a.rect.top - videoRect.top) - Math.abs(b.rect.top - videoRect.top));
    for (const { link } of permalinks.slice(0, 8)) {
      const tweetId = link.href.match(/status\/(\d+)/)?.[1] || '';
      let node = link;
      for (let level = 0; node && level < 8; level += 1, node = node.parentElement) {
        if (node.contains(video)) {
          return {
            tweetId,
            tweetAuthor: getTweetAuthorFromLink(link),
            tweetText: node.querySelector('[data-testid="tweetText"]')?.innerText || ''
          };
        }
      }
    }
    const nearest = permalinks[0]?.link;
    const tweetId = nearest?.href.match(/status\/(\d+)/)?.[1] || '';
    const tweetAuthor = nearest ? getTweetAuthorFromLink(nearest) : '';
    const textNodes = [...document.querySelectorAll('[data-testid="tweetText"], div[lang]')]
      .map(element => ({ element, rect: element.getBoundingClientRect() }))
      .filter(item => videoRect && item.rect.height > 0 && item.element.innerText.trim().length > 8 && Math.abs(item.rect.top - videoRect.top) < 1000)
      .sort((a, b) => Math.abs(a.rect.bottom - videoRect.top) - Math.abs(b.rect.bottom - videoRect.top));
    return { tweetId, tweetAuthor, tweetText: textNodes[0]?.element.innerText || '' };
  };
  button.addEventListener('click', async () => {
    if (downloadInProgress) return;
    downloadInProgress = true;
    setButtonState('downloading', '正在准备下载');
    const url = chooseUrl(currentVideo);
    const context = getTweetContext(currentVideo);
    const fallbackDescription = context.tweetText || document.querySelector('meta[property="og:description"]')?.content || 'x-video';
    let filename = Array.from(fallbackDescription.replace(/\s+/g, ' ').trim()).slice(0, 20).join('') || 'x-video';
    setButtonState('downloading', context.tweetId ? `正在准备下载：${filename}` : '正在查找视频来源');
    try {
      const metadata = context.tweetId
        ? normalizeMetadata(await Promise.race([
            browser.runtime.sendMessage({
              type: 'get-variants',
              tweetId: context.tweetId,
              username: context.tweetAuthor
            }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('视频源请求超时')), 12000))
          ]))
        : { variants: [], text: '' };
      const variants = metadata.variants;
      const description = metadata.text || fallbackDescription;
      filename = Array.from(description.replace(/\s+/g, ' ').trim()).slice(0, 20).join('') || 'x-video';
      const downloadUrl = variants?.[0]?.url || url;
      if (!downloadUrl || /^(blob:|.*\.m3u8(?:$|[?#]))/i.test(downloadUrl) || /\.m4s(?:$|[?#])/i.test(downloadUrl)) {
        throw new Error(context.tweetId ? '没有找到 MP4 视频源' : '无法识别当前视频所属帖子');
      }
      const result = await requestDownload(downloadUrl, filename);
      if (!result?.ok) throw new Error(result?.error || 'Firefox 没有创建下载任务');
      if (result.browserDownload) {
        downloadInProgress = false;
        setButtonState('complete', '已交给 Firefox 下载');
        setTimeout(() => resetButton(), 1800);
        return;
      }
      activeDownloadId = result.downloadId;
      if (result.state) {
        handleDownloadState({ type: 'download-state', downloadId: result.downloadId, state: result.state });
      } else {
        setButtonState('downloading', `正在下载：${filename}`);
      }
    } catch (error) {
      downloadInProgress = false;
      activeDownloadId = null;
      const title = error.message || '下载失败';
      setButtonState(null, title);
      setTimeout(() => resetButton(), 5000);
    }
  });
  browser.runtime.onMessage.addListener(handleDownloadState);
  new MutationObserver(refresh).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('fullscreenchange', () => {
    const target = document.fullscreenElement || document.documentElement;
    if (document.fullscreenElement) {
      button.dataset.fullscreen = 'true';
      if (button.parentElement !== target) target.appendChild(button);
    } else {
      delete button.dataset.fullscreen;
      if (button.parentElement !== document.body) document.body.appendChild(button);
    }
    refresh();
  });
  setInterval(refresh, 500);
  window.addEventListener('scroll', refresh, true);
  window.addEventListener('resize', refresh);
  refresh();
})();

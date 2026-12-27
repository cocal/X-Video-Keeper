/* global browser */
(() => {
  document.getElementById('xvd-download')?.remove();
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
  const isMediaSearchPage = () => window.location.pathname === '/search'
    && new URLSearchParams(window.location.search).get('f') === 'media';
  const minimumVideoWidth = 120;
  const minimumVideoHeight = 80;
  const buttonSize = 34;
  const viewportPadding = 8;
  const chooseUrl = (video) => video?.currentSrc || video?.src || video?.querySelector('source')?.src || '';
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
  const getTweetIdFromLink = link => link.href.match(/\/status\/(\d+)\/video\//)?.[1] || '';
  const downloadFromMediaSearch = async (link, searchButton) => {
    if (searchButton.dataset.state === 'downloading') return;

    const tweetId = getTweetIdFromLink(link);
    if (!tweetId) return;

    searchButton.dataset.state = 'downloading';
    searchButton.innerHTML = loadingIcon;
    searchButton.title = '正在准备下载';
    searchButton.setAttribute('aria-label', searchButton.title);

    const card = link.closest('article') || link.closest('[data-testid="cellInnerDiv"]') || link.parentElement;
    const description = card?.querySelector('[data-testid="tweetText"]')?.innerText
      || document.querySelector('meta[property="og:description"]')?.content
      || 'x-video';
    const filename = Array.from(description.replace(/\s+/g, ' ').trim()).slice(0, 20).join('') || 'x-video';

    try {
      const variants = await Promise.race([
        browser.runtime.sendMessage({ type: 'get-variants', tweetId }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('视频源请求超时')), 12000))
      ]);
      const downloadUrl = variants?.[0]?.url;
      if (!downloadUrl) throw new Error('没有找到 MP4 视频源');

      const result = await browser.runtime.sendMessage({ type: 'download-video', url: downloadUrl, filename });
      if (!result?.ok) throw new Error(result?.error || 'Firefox 没有创建下载任务');
      mediaSearchDownloadIds.set(result.downloadId, searchButton);
      searchButton.title = `正在下载：${filename}`;
      searchButton.setAttribute('aria-label', searchButton.title);
    } catch (error) {
      searchButton.dataset.state = 'error';
      searchButton.innerHTML = downloadIcon;
      searchButton.title = error.message || '下载失败';
      searchButton.setAttribute('aria-label', searchButton.title);
      setTimeout(() => {
        searchButton.dataset.state = '';
        searchButton.title = '保存此视频';
        searchButton.setAttribute('aria-label', searchButton.title);
      }, 5000);
    }
  };
  const refreshMediaSearchButtons = () => {
    const links = isMediaSearchPage()
      ? [...document.querySelectorAll('a[href*="/status/"][href*="/video/"]')]
        .filter(link => getTweetIdFromLink(link))
      : [];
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

      const rect = link.getBoundingClientRect();
      const isVisible = rect.width >= minimumVideoWidth && rect.height >= minimumVideoHeight
        && rect.top >= viewportPadding && rect.bottom <= window.innerHeight - viewportPadding
        && rect.right > 0 && rect.left < window.innerWidth
        && !link.closest('[data-testid="sidebarColumn"], [aria-label*="Trending"], [aria-label*="趋势"]');
      searchButton.hidden = !isVisible;
      if (isVisible) {
        searchButton.style.left = `${Math.min(window.innerWidth - buttonSize - viewportPadding, rect.right - buttonSize - viewportPadding)}px`;
        searchButton.style.top = `${rect.top + viewportPadding}px`;
      }
    }
  };
  const refresh = () => {
    currentVideo = findCurrentVideo();
    button.hidden = isMediaSearchPage() || !currentVideo;
    if (currentVideo) {
      const rect = currentVideo.getBoundingClientRect();
      const isFullscreen = Boolean(document.fullscreenElement);
      const useViewportPosition = isFullscreen || window.innerWidth <= 600;
      button.dataset.viewport = String(useViewportPosition);
      // X 的全屏播放器右上角会固定显示更多菜单，给下载按钮留出独立区域。
      const rightInset = isFullscreen ? 112 : 12;
      const left = useViewportPosition
        ? Math.max(viewportPadding, Math.min(rect.right - buttonSize - rightInset, window.innerWidth - buttonSize - rightInset))
        : rect.right + window.scrollX - buttonSize - 12;
      const top = useViewportPosition
        ? Math.max(viewportPadding, Math.min(window.innerHeight - buttonSize - viewportPadding, rect.top + 12))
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
          return { tweetId, tweetText: node.querySelector('[data-testid="tweetText"]')?.innerText || '' };
        }
      }
    }
    const nearest = permalinks[0]?.link;
    const tweetId = nearest?.href.match(/status\/(\d+)/)?.[1] || '';
    const textNodes = [...document.querySelectorAll('[data-testid="tweetText"], div[lang]')]
      .map(element => ({ element, rect: element.getBoundingClientRect() }))
      .filter(item => videoRect && item.rect.height > 0 && item.element.innerText.trim().length > 8 && Math.abs(item.rect.top - videoRect.top) < 1000)
      .sort((a, b) => Math.abs(a.rect.bottom - videoRect.top) - Math.abs(b.rect.bottom - videoRect.top));
    return { tweetId, tweetText: textNodes[0]?.element.innerText || '' };
  };
  button.addEventListener('click', async () => {
    if (downloadInProgress) return;
    downloadInProgress = true;
    setButtonState('downloading', '正在准备下载');
    const url = chooseUrl(currentVideo);
    const context = getTweetContext(currentVideo);
    const description = context.tweetText || document.querySelector('meta[property="og:description"]')?.content || 'x-video';
    const filename = Array.from(description.replace(/\s+/g, ' ').trim()).slice(0, 20).join('') || 'x-video';
    setButtonState('downloading', context.tweetId ? `正在准备下载：${filename}` : '正在查找视频来源');
    try {
      const variants = context.tweetId
        ? await Promise.race([
            browser.runtime.sendMessage({ type: 'get-variants', tweetId: context.tweetId }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('视频源请求超时')), 12000))
          ])
        : [];
      const downloadUrl = variants?.[0]?.url || url;
      if (!downloadUrl || /^(blob:|.*\.m3u8(?:$|[?#]))/i.test(downloadUrl) || /\.m4s(?:$|[?#])/i.test(downloadUrl)) {
        throw new Error(context.tweetId ? '没有找到 MP4 视频源' : '无法识别当前视频所属帖子');
      }
      const result = await browser.runtime.sendMessage({ type: 'download-video', url: downloadUrl, filename });
      if (!result?.ok) throw new Error(result?.error || 'Firefox 没有创建下载任务');
      activeDownloadId = result.downloadId;
      setButtonState('downloading', `正在下载：${filename}`);
    } catch (error) {
      downloadInProgress = false;
      activeDownloadId = null;
      setButtonState(null, error.message || '下载失败');
      resetButton();
      setTimeout(() => resetButton(), 5000);
    }
  });
  browser.runtime.onMessage.addListener(message => {
    if (message?.type !== 'download-state') return;
    const searchButton = mediaSearchDownloadIds.get(message.downloadId);
    if (searchButton) {
      mediaSearchDownloadIds.delete(message.downloadId);
      searchButton.dataset.state = message.state === 'complete' ? 'complete' : 'error';
      searchButton.innerHTML = message.state === 'complete' ? completeIcon : downloadIcon;
      searchButton.title = message.state === 'complete' ? '下载完成' : '下载中断';
      searchButton.setAttribute('aria-label', searchButton.title);
      setTimeout(() => {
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
    resetButton();
    setTimeout(() => resetButton(), 3000);
  });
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

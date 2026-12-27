# X Video Keeper

Firefox 临时加载扩展：打开 `about:debugging#/runtime/this-firefox`，选择“临时载入附加组件”，选中 `manifest.json`。

扩展会在 X 页面检测当前 HTML5 video，并在视频右上角显示保存图标。媒体搜索页会在每个视频结果卡片上显示独立的保存按钮。页面滚动时图标跟随视频移动，全屏时仍显示在视频右上角。

注意：X 常把视频放在需要鉴权的媒体地址中，Firefox 下载器可能因权限或分段流而失败。此版本下载的是浏览器当前拿到的 `currentSrc`，后续可再增加分段视频合并和清晰度选择。

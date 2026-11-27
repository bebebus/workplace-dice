# 摇骰子（Workplace Dice）

独立部署的零依赖移动端优先 H5 摇骰子小游戏，可直接嵌入简聊工作台（iOS / Android / Web）。

## 1. 本地预览与测试

需 Node.js 18+（无第三方 npm 依赖）：

```bash
# 运行全部单元测试
npm test

# 启动本地静态预览服务器（默认 http://localhost:8088）
npm run serve
```

可用 `PORT=9000 npm run serve` 自定义监听端口。

## 2. 独立服务器部署

本项目全部运行时资源均在 `public/` 目录内，无后端接口、无外链依赖。

### 方式 A：Docker 一键部署 + HTTPS 反向代理

```bash
docker build -t workplace-dice:latest .
docker run -d --name workplace-dice --restart unless-stopped -p 127.0.0.1:8088:80 workplace-dice:latest
```

在宿主机前置 Nginx 或 Caddy 配置 HTTPS 反向代理到 `http://127.0.0.1:8088`（示例域名 `https://dice.example.com/`）：

```nginx
server {
    listen 443 ssl http2;
    server_name dice.example.com;

    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8088;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

> **重要**：前置反代或 CDN 切勿额外注入 `X-Frame-Options: DENY` 或 `SAMEORIGIN`，否则 Web 端简聊工作台无法通过 `iframe` 跨域加载本应用。仓库内置的 `nginx.conf` 已放行跨域嵌入，并对 `index.html` 与 `sw.js` 禁用强缓存。

### 方式 B：静态目录托管（Nginx / Cloudflare Pages / 对象存储）

直接将 `public/` 目录内容上传至任意支持 HTTPS 的静态托管服务即可：

- **独立 Nginx**：将 `public/` 复制到站点根目录，并参考仓库根目录 `nginx.conf` 配置响应头与缓存策略（`index.html` 与 `sw.js` 使用 `Cache-Control: no-cache, no-store, must-revalidate`）。
- **Cloudflare Pages / 静态平台**：构建命令留空，输出目录设为 `public`。

## 3. 简聊管理后台「工作台应用管理」配置清单

登录简聊管理后台，进入 **工作台 → 工作台应用管理 → 新增应用**，按如下参数填写：

| 配置项 | 推荐值 |
| --- | --- |
| 应用名称 | `摇骰子` |
| 应用图标 | 上传仓库内 [`public/icon.png`](public/icon.png)（512×512 PNG） |
| 打开方式 | `0 网页` |
| 打开位置 | `0 端内` |
| OAuth 开关 | `关闭`（本应用无需用户信息授权） |
| Web 路由 | `https://dice.example.com/`（替换为实际 HTTPS 地址） |
| App 路由 | `https://dice.example.com/`（替换为实际 HTTPS 地址） |

## 4. 移动端与 iOS 摇一摇注意事项

- **必须使用 HTTPS**：iOS Safari / WKWebView 仅在 HTTPS 安全上下文下开放 `DeviceMotionEvent.requestPermission()` 动作传感器权限；HTTP 环境下将自动降级为点击「摇一摇」按钮及长按骰盅交互。
- **权限触发方式**：iOS 首次开启摇一摇时，需在应用内通过用户手势（点击顶栏摇一摇开关或「摇一摇」按钮）授权动作与方向传感器。
- **离线更新**：应用内置 Service Worker（`public/sw.js`）缓存核心资源，若需发布新版本，同步更新 `sw.js` 中的 `CACHE_NAME` 即可触发客户端静默更新。

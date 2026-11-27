# 摇骰子（Workplace Dice）

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)
[![Free Forever](https://img.shields.io/badge/Commercial_Use-Free_Forever-2E7D32.svg)](#开源许可永久免费承诺与赞助)

独立部署的零依赖移动端优先 H5 摇骰子小游戏，可直接通过移动端 WebView 或桌面端 `iframe` 嵌入各类 IM / 办公工作台（iOS / Android / Web）。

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

> **重要**：前置反代或 CDN 切勿额外注入 `X-Frame-Options: DENY` 或 `SAMEORIGIN`，否则 Web 端工作台无法通过 `iframe` 跨域加载本应用。仓库内置的 `nginx.conf` 已放行跨域嵌入，并对 `index.html` 与 `sw.js` 禁用强缓存。

### 方式 B：静态目录托管（Nginx / Cloudflare Pages / 对象存储）

直接将 `public/` 目录内容上传至任意支持 HTTPS 的静态托管服务即可：

- **独立 Nginx**：将 `public/` 复制到站点根目录，并参考仓库根目录 `nginx.conf` 配置响应头与缓存策略（`index.html` 与 `sw.js` 使用 `Cache-Control: no-cache, no-store, must-revalidate`）。
- **Cloudflare Pages / 静态平台**：构建命令留空，输出目录设为 `public`。

## 3. 工作台应用接入参考

在管理后台的工作台应用管理中新增网页应用，可参考如下参数配置：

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

---

## 开源许可、永久免费承诺与赞助

> [!IMPORTANT]
> **允许免费商用 · 永久免费 · 永不出收费高级功能**
>
> - 本项目基于 **[Apache License 2.0](./LICENSE)** 开源发布，可免费用于任意个人、开源与商业产品，**零商业授权费、零联网鉴权、无水印、无调用限制**。
> - 我们郑重承诺**永不收费，永远不会推出任何收费版本、付费解锁或收费的高级功能**——全部功能平等开源，持续免费维护。

### 自愿赞助支持

<table>
  <tr>
    <td width="220" align="center" valign="middle">
      <img src="./docs/assets/sponsor-evm-qr.png" width="196" alt="EVM Sponsor Address QR Code" />
    </td>
    <td valign="middle">
      <p>如果 <strong>Workplace Dice</strong> 为你的产品上线或研发节省了宝贵时间，欢迎通过下方地址或扫码自愿赞助，支持项目持续迭代与真机适配：</p>
      <p>
        <img src="https://img.shields.io/badge/ETH-627EEA?style=flat-square&logo=ethereum&logoColor=white" alt="ETH" />
        <img src="https://img.shields.io/badge/USDT-26A17B?style=flat-square&logo=tether&logoColor=white" alt="USDT" />
        <img src="https://img.shields.io/badge/USDC-2775CA?style=flat-square" alt="USDC" />
        <img src="https://img.shields.io/badge/BSC-F0B90B?style=flat-square&logo=binance&logoColor=black" alt="BSC" />
        <img src="https://img.shields.io/badge/Arbitrum-28A0F0?style=flat-square" alt="Arbitrum" />
        <img src="https://img.shields.io/badge/Polygon-8247E5?style=flat-square&logo=polygon&logoColor=white" alt="Polygon" />
      </p>
      <p><strong>EVM 通用赞助地址（点击右侧按钮一键复制）：</strong></p>
      <pre><code>0x70Ce069e59B3a5B0e3d83a8500094b6666666666</code></pre>
      <sub>完全自愿，不与任何功能、授权或技术支持挂钩。感谢每一位支持开源生态的开发者 ❤️</sub>
    </td>
  </tr>
</table>

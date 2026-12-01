# kanban.lumioi.com：看板功能 · 无限画布

讲解 T3 Code 看板功能的可编辑无限画布。所有人都能看；输入团队口令后可以在网页里直接修改，修改会自动保存，并保留历史版本。

代码放在 `xcwang0302/t3code` 仓库的 `kanban-lumioi` 分支。这个分支只装这个网站，和 T3 Code 的代码没有共同历史，不要把它合并进 `folders` 或其他分支。

## 能改什么
登录后页面上的内容都能改，边打字边保存，其他开着页面的人大约一秒内看到，不用刷新：
- 页面标题：双击。
- 区块：双击改标题、说明和编号；点区块头部选中后可以换颜色、调宽度、上下左右移动、删除；编辑栏的「＋ 区块」新建。
- 卡片：双击改文字；选中后可以换样式、复制、拖动、调宽、圈成分组、删除；编辑栏的「＋ 卡片」新建。
- 分组：改名、加减卡片、拆掉。
- 箭头：改文字、颜色、虚线、方向，起点和终点各从哪一边出发。
- 讲解：每一步的标题和文字、聚焦哪些卡片、顺序（前移、后移）、顶部按钮名。

两个人同时改时按卡片合并：改的是不同卡片，两边都保留；改的是同一张卡片的同一处，后保存的生效。撤销只撤自己的改动。

## 组成
- `public/`：页面（`index.html`、`app.js`、`app.css`）、初始内容 `default-doc.json`、安全头 `_headers`
- `src/worker.js`：接口
  - `GET /api/doc`、`GET /api/rev`：公开
  - `GET /api/ws`：公开的 WebSocket，只读。每次保存后，服务器把新版本推给所有开着的页面，并广播在线人数
  - `POST /api/login`：用口令换取 30 天有效的登录凭证；同一 IP 15 分钟内输错 8 次会被暂时拒绝
  - `PUT /api/doc`、`/api/history`：需要登录
- 实时通道是一个 Durable Object（`Room`，在 `src/worker.js` 里），它只转发，不存数据。通道断开时页面自动重连，重连期间每 6 秒查一次有没有新版本
- `schema.sql`：建表。`seed.sql` 和 `public/default-doc.json` 由 `node scripts/make-default-doc.mjs <board-canvas.html>` 生成
- 数据存在 Cloudflare D1 的 `kanban-lumioi` 数据库，部署在个人 Cloudflare 账号下（`wrangler.toml` 里的 `account_id`）

## 常用操作
- 部署：`wrangler deploy`。`schema.sql` 有改动时，先运行 `wrangler d1 execute kanban-lumioi --remote --file schema.sql`（里面的语句可以重复执行）。不要对线上运行 `seed.sql`，它会用初始内容盖掉大家的修改。
- 换口令：先把新口令写进 `.edit-password`，再运行 `wrangler secret put EDIT_PASSWORD < .edit-password`。换口令后所有人都要重新登录。
- 恢复旧版本：
  - 在网页「编辑 › 历史版本」里点一版先预览，再选「恢复到这一版」；
  - 数据库本身还有 D1 Time Travel，免费版保留 7 天。

## 本地测试
```sh
echo "EDIT_PASSWORD=test-pass-123" > .dev.vars
wrangler d1 execute kanban-lumioi --local --file schema.sql
wrangler d1 execute kanban-lumioi --local --file seed.sql
wrangler dev --local --port 8787
cd test && npm install && node ui.mjs      # 51 项端到端检查，只能对本地跑：它会写入测试内容和恶意 HTML
node live.mjs                              # 在 test/ 里运行。对线上做只读检查：会登录、会连实时通道，但不改任何内容
```

`compatibility_date` 设为 2026-04-28，因为本机的 wrangler 4.84 最高只支持到这一天。

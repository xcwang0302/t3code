# kanban.lumioi.com：看板功能 · 无限画布

讲解 T3 Code 看板功能的可编辑无限画布。所有人都能看；输入团队口令后可以在网页里直接修改，修改会自动保存，并保留历史版本。

代码放在 `xcwang0302/t3code` 仓库的 `kanban-lumioi` 分支。这个分支只装这个网站，和 T3 Code 的代码没有共同历史，不要把它合并进 `folders` 或其他分支。

代码里各部分怎么配合（文档结构、保存和合并、实时通道、更新怎么算出来），见 [`docs/how-it-works.md`](docs/how-it-works.md)。

## 能改什么
登录后页面上的内容都能改，边打字边保存，其他开着页面的人大约一秒内看到，不用刷新：
- 页面标题：双击。
- 区块：双击改标题、说明和编号；点区块头部选中后可以换颜色、调宽度、上下左右移动、删除；编辑栏的「＋ 区块」新建。
- 卡片：双击改文字；选中后可以换样式、复制、拖动、调宽、圈成分组、删除；编辑栏的「＋ 卡片」新建。
- 分组：改名、加减卡片、拆掉。
- 箭头：改文字、颜色、虚线、方向，起点和终点各从哪一边出发。
- 讲解：每一步的标题和文字、聚焦哪些卡片、顺序（前移、后移）、顶部按钮名。

两个人同时改时按卡片合并：改的是不同卡片，两边都保留；改的是同一张卡片的同一处，后保存的生效。撤销只撤自己的改动。

## 更新和投票
顶部的「更新」按钮打开一个列表，列出每个人改了什么。不登录也能看；投票要登录。
- 一条更新是什么：一个人改了一张卡片、一条箭头、一个分组、一个区块、一步讲解或页面标题的内容。新建和删除也算。
- 不算更新的改动：拖动位置、调宽度、换颜色、调顺序。
- 同一个人对同一项只有一条待投票的更新：
  - 再改，这条更新的内容跟着变，已有的票清零，因为投的是旧内容；
  - 改回原样，这条更新自动消失。
- 投票：每条更新 3 票。提出的人算 1 票同意，再有 2 个人同意就通过。
  - 可以投同意或不同意；通过之前可以改票或收回。
  - 提出的人不能给自己投；可以「撤回」，画布上的内容不变。
  - 通过之后不能再改票。
- 筛选：「全部」「我提的」「等我投票」「已通过」。点一条更新，画布移到那张卡片并显示原来和现在的内容。
- 「已通过」里有「复制已通过的清单」，用来把通过的更新记下来，放进下一轮迭代。

限制：
- 「谁」只按登录时填的名字区分，没有个人账号。两个人填同一个名字会被当成一个人，也防不了有人填别人的名字。
- 一次保存改动超过 30 项（恢复历史版本时会这样）不记成更新。
- 箭头和讲解步骤的更新在画布上没有轮廓，只会把画布移过去。

## 组成
- `public/`：页面（`index.html`、`app.js`、`app.css`）、初始内容 `default-doc.json`、安全头 `_headers`
- `src/worker.js`：接口
  - `GET /api/doc`、`GET /api/rev`：公开
  - `GET /api/ws`：公开的 WebSocket，只读。每次保存后，服务器把新版本推给所有开着的页面，并广播在线人数
  - `POST /api/login`：用口令换取 30 天有效的登录凭证；同一 IP 15 分钟内输错 8 次会被暂时拒绝
  - `PUT /api/doc`、`/api/history`：需要登录
  - `GET /api/updates`：公开，列出待投票和已通过的更新
  - `POST /api/updates/:id/vote`（`{name, vote}`，`vote` 为 1 同意、-1 不同意、0 收回）、`POST /api/updates/:id/withdraw`：需要登录
- `src/updates.js`：比对一次保存前后的内容，得出改了哪些项。`worker.js` 在每次保存成功后调用它，结果写进 `updates` 表，票写进 `votes` 表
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
S=$(mktemp -d)                             # 每次用一个新的空数据库目录，上一轮测试留下的内容会让结果不准
wrangler d1 execute kanban-lumioi --local --persist-to "$S" --file schema.sql
wrangler d1 execute kanban-lumioi --local --persist-to "$S" --file seed.sql
wrangler dev --local --port 8787 --persist-to "$S"
cd test && npm install && node ui.mjs      # 80 项端到端检查，只能对本地跑：它会写入测试内容和恶意 HTML
node live.mjs                              # 在 test/ 里运行。对线上做只读检查：会登录、会连实时通道、会打开更新列表，但不改内容、不投票
```

`compatibility_date` 设为 2026-04-28，因为本机的 wrangler 4.84 最高只支持到这一天。

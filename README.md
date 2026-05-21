# standard-udt-devnet-demo

基于 offckb devnet 的标准 UDT 全流程演示项目，覆盖：

- sUDT：部署/创建 metadata、mint、transfer
- xUDT：部署/创建 metadata、mint、transfer
- xUDT 黑名单：启用黑名单、加入地址、预期拦截、移除地址、恢复转账

## 帖子内容和工具要点

本次实践对应的核心思路是：

- `ckb-standard-udt-contracts` 提供标准化的 `sudt / sudt-meta / xudt / xudt-meta / access-list` 合约。
- `offckb` 负责本地链（devnet）和合约部署，适合快速、可重复验证。
- `@ckb-ccc/core` 负责客户端侧构造交易、补容量、补手续费、发交易、等确认。
- `udt-encoder` 负责编码 metadata/access-list 的 Molecule 数据。

相比 testnet，devnet 的优势是：

- 成本低：无需大量测试网 CKB。
- 稳定性高：不依赖公共 faucet 和外部网络抖动。
- 可回滚：随时 `offckb clean -d` 清空重来。

## 目录说明

```text
standard-udt-demo-app/
├── scripts/
│   └── standard-udt-devnet-demo.cjs   # 一键执行 demo（核心）
├── deployment/
│   ├── system-scripts.json            # 系统脚本信息
│   └── devnet-scripts.json            # 本地 devnet 部署产物
├── tools/
│   ├── udt-encoder/                   # metadata/access-list 编码工具
│   └── ckb-standard-udt-contracts/lib/types/
└── package.json
```

## 前置要求

- Node.js 20+
- pnpm
- Rust + cargo
- offckb CLI（`npm i -g @offckb/cli`）
- 本机已准备 `ckb-standard-udt-contracts` 源码并可编译 debug 二进制

## 快速复现（devnet）

1. 安装依赖

```bash
pnpm install
```

1. 启动干净 devnet

```bash
offckb clean -d
offckb node --network devnet
```

1. 部署标准合约（在另一个终端执行）

```bash
cd /Users/retric/Desktop/standard-udt-contract-suite-demo-20260521
offckb deploy --yes --network devnet --target devnet-deploy-target --output devnet-deployment \
   ckb-standard-udt-contracts/build/debug/access-list \
   ckb-standard-udt-contracts/build/debug/always_success \
   ckb-standard-udt-contracts/build/debug/sudt \
   ckb-standard-udt-contracts/build/debug/sudt-meta \
   ckb-standard-udt-contracts/build/debug/xudt \
   ckb-standard-udt-contracts/build/debug/xudt-meta
cp /Users/retric/Desktop/standard-udt-contract-suite-demo-20260521/devnet-deployment/scripts.json ./deployment/devnet-scripts.json
```

1. 执行一键 demo

```bash
pnpm run demo:devnet:standard-udt
```

## Demo 流程（脚本内顺序）

1. 创建 sUDT metadata（untracked）
2. mint sUDT 给 owner
3. transfer sUDT 到 user1
4. 创建 xUDT metadata（access-list disabled）
5. mint xUDT 给 owner
6. transfer xUDT 到 user1（禁用访问控制）
7. 启用 xUDT 黑名单模式并创建全域 access-list shard
8. 把 user1 加入黑名单
9. 尝试转账给 user1（预期失败，错误码 61）
10. 把 user1 从黑名单移除
11. 再次转账给 user1（成功）

## 最近一次成功运行记录

- create sudt-meta: `0x6921a4721b36ac336cda5aabef06b6041616984725221a24dac38dc7569e0cbb`
- mint sUDT: `0x9b0ead3a34b110036ab7dbfab26079b161eda6344e8bcbb1b72b203b230dd4a2`
- transfer sUDT: `0xb6df82aa8546d092fbd504287f1eb2a7152c9759be5b89106e4c17713806e406`
- create xudt-meta: `0xbb755fdd02efc35455d6ade066344b0bc3fb635cb83b95f9a61ba8c9973c270f`
- mint xUDT: `0xda896881bcc84ab49a8b2879c16a8732566052ef7eb13d6e2cee8bda14c8eec3`
- transfer xUDT(disabled): `0x61fafab1250f242bcf00a30550f8d6354a6853532546beb88c8b705077efccc9`
- enable blacklist: `0xb1149ae59056d7c7a203dbf41006bfd924df476d439a1a69fd09f74cf0ec9333`
- add blacklist(user1): `0x5939ad3a881e49cf2dbb87cb035a63e6b12c4a24e66a6bd9d3d91f4fa838d3f1`
- remove blacklist(user1): `0x6d360dd1435f43bbf498d52de7c7daf584634bc0616e8318de729b563e9a3b69`
- transfer xUDT(after remove): `0x0ea3bbe18625233662ce4943e544e9ab952c127bf03907ac793a6ab8cba9213d`

最终余额：

- sUDT owner: `700`
- sUDT user1: `300`
- xUDT owner: `700`
- xUDT user1: `200`

## 说明

- 预期失败步骤是正确行为：向黑名单地址转 xUDT 会被合约拒绝。
- 如果想从零复现，先 `offckb clean -d` 再部署、再跑脚本。

# 发布到 GitHub（让其他设备自动更新）

插件本身不需要构建；GitHub 只负责托管和发布。推荐用 **GitHub Releases + BRAT**。

## 1. 创建仓库

在 GitHub 新建一个空仓库，例如 `ink-formula-manager`，不要勾选 README（避免冲突）。

## 2. 推送代码

在电脑上进入本目录，执行（把 `YOUR_NAME` 和 `YOUR_REPO` 换成实际值）：

```bash
git init
git add .
git commit -m "release: v1.4.1"
git branch -M main
git remote add origin https://github.com/YOUR_NAME/YOUR_REPO.git
git push -u origin main
```

> 如果本机没有 git 凭据，先在 GitHub 创建 Personal Access Token，或使用 GitHub Desktop / 网页上传。不要把 token 发到聊天里。

## 3. 打标签，自动发布

版本号必须和 `manifest.json` 的 `version` 一致：

```bash
git tag 1.4.1
git push origin 1.4.1
```

仓库里的 `.github/workflows/release.yml` 会：

- 校验 `manifest.json` 版本和 tag；
- 打包 `ink-formula-manager-1.4.1.zip`；
- 创建 GitHub Release，并上传 `main.js`、`manifest.json`、`styles.css`、`versions.json` 和 zip。

如果 Actions 不可用，也可以在 GitHub Release 页面手动上传这 5 个文件，效果一样。

## 4. 其他设备自动更新（BRAT）

1. 在 Obsidian 的社区插件里安装 **BRAT**（Beta Reviewers Auto-update Tool）；
2. BRAT 命令面板 → **Add Beta plugin**；
3. 填 `YOUR_NAME/YOUR_REPO`；
4. 启用 `调墨配方管理`；
5. 以后发新 tag / release，BRAT 会检查并更新。

## 5. 手动更新

其他设备也可以直接下载 Release 里的 `ink-formula-manager-1.4.1.zip`，解压覆盖 `.obsidian/plugins/ink-formula-manager/`，然后重启 Obsidian。

## 注意

- 不要提交 `node_modules`、release zip 或包含个人配方的 Obsidian 库；
- 仓库里只放插件代码、manifest、样式、README、LICENSE 和测试；
- 如果你不想公开源码，可以用私有仓库 + BRAT（BRAT 需要能访问仓库），或者只私下传 zip。

# 墨页协作规则

提交前可用 `scripts/submit-update.ps1` 对指定文件运行项目检查并同步至 `bear0range/mdReader` 私有仓库。安装和发布检查详见 `docs/DISTRIBUTION.md`。真实发布密钥位于受限的本机目录，不得暂存。

需求以 docs/PRODUCT_REQUIREMENTS.md 为基线。按 docs/DEVELOPMENT_PLAN.md 的模块所有权开发。每次完成可验证的更新后，检查变更、执行对应测试、创建描述清晰的 Git 提交并推送到用户指定的 GitHub 分支。远端不明确时仅本地提交。处理远端分叉前检查既有历史，禁止强制推送。不得提交用户文档、凭据、签名私钥、本地环境或测试生成的工作区。记录未通过或受外部条件约束的验证。

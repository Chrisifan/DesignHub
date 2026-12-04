#!/bin/zsh
cd "${0:A:h}/.." || exit 1
if ! command -v node >/dev/null || ! command -v pnpm >/dev/null; then
  echo '请先安装 Node.js 22+ 和 pnpm 10.23.0，再运行 pnpm install。'
else
  pnpm updates
fi
echo
read -r '?按回车关闭窗口…'

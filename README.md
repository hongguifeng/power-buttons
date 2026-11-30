# @local/power-buttons

在 Harness Web UI 的会话标题栏右侧（`…` 菜单左边）加**一个**电源按钮：点开弹窗，
里面才是三个动作。

| 弹窗里的按钮 | 动作 | 命令（默认） |
| --- | --- | --- |
| 重启电脑（环形箭头） | 重启进 Ubuntu | `systemctl reboot` |
| 重启到 Windows（双箭头） | 本次启动进 Windows（一次性） | `sudo -n /usr/local/bin/dsh-boot-windows` 然后 `systemctl reboot` |
| 关机（电源符号） | 关机 | `systemctl poweroff` |

- 点电源按钮 → 弹窗列出三个动作 → 选一个 → 同一个弹窗切到确认步骤（`返回` 可回到列表）。
  也就是破坏性动作永远是“两次点击”，但标题栏只占一个 28px 图标位；
- 确认框支持 Esc 取消、点遮罩取消、Tab 焦点循环，焦点默认落在安全的那一项上；
- 重启/关机默认延迟 3 秒再执行，让 HTTP 响应先回到页面，确认框里显示“已发送，N 秒后重启/关机”；
- 关机后电脑保持关机，需要手动开机；重启后 `dsh-web.service` 会随用户 systemd 自动拉起，
  刷新页面即可继续（浏览器会自动重连）；
- “重启到 Windows”会先设好固件的一次性启动项（UEFI `BootNext`），成功后才安排重启；
  它只影响**下一次**启动，之后的默认启动项不变（仍回 Ubuntu）；
- 电源按钮在**会话标题栏右侧**。标题栏只对有内容的会话渲染，所以空白新会话以及设置、插件等
  主面板里看不到它；需要时切回一个有对话的会话即可。

## 重启到 Windows 的一次性设置

“重启到 Windows”要写 UEFI 变量，必须 root。插件本身以普通用户运行，所以配一个**只能做这一件事**
的 root 小工具 + 一条免密 sudo 规则。只需做一次：

```bash
sudo ./root/install.sh
```

它会：

1. 把 [`root/dsh-boot-windows`](root/dsh-boot-windows) 装到 `/usr/local/bin/dsh-boot-windows`（root:root 0755）；
2. 写 `/etc/sudoers.d/dsh-boot-windows`：只允许执行这个脚本，命令和参数写死，不开放 `efibootmgr` 本身；
3. `visudo -c` 校验语法，并跑一次 `--check`（只读，确认能找到 “Windows Boot Manager” 启动项）。

撤销权限：`sudo rm /etc/sudoers.d/dsh-boot-windows`（脚本本身可留着，手动 `sudo dsh-boot-windows` 仍可用）。
卸载脚本：`sudo rm /usr/local/bin/dsh-boot-windows`。

工具的行为（[`root/dsh-boot-windows`](root/dsh-boot-windows)）：

- 从 `efibootmgr` 输出里找名字是 `Windows Boot Manager` 的那一项（本机是 `0000`），
  用 `efibootmgr --bootnext <该编号>` 设定**一次性**启动项；找不到就直接报错退出；
- `--check` 只读，确认 `efibootmgr` 可用、UEFI 环境、以及 Windows 启动项存在；
- 不碰 `BootOrder`，所以不会把 Windows 设成默认系统。
- 如果 Windows 自己把启动顺序改成了它优先（Windows 更新后偶尔会），用
  `sudo efibootmgr --bootorder 0001,0000` 恢复 Ubuntu 优先（编号以 `efibootmgr` 实际输出为准）。

页面上的“重启到 Windows”打开确认框时会先跑一次 `--check`：没装好就直接在框里提示，
确认按钮保持禁用，不会出现点了没反应的假成功。

## 实现

- **Host 半**（`index.js`）：在 Connection 的 `/api` 认证围栏内注册三个精确 Fetch 路由
  `POST /api/power.reboot`、`POST /api/power.windows`、`POST /api/power.poweroff`。
  路由继承浏览器的 Cookie、Host 与 Origin 校验，只有本机已认证页面能调用，跨站请求在进入
  处理函数前就被拒绝（403），无 Cookie 为 401。
  - 重启/关机：先按 PATH 解析可执行文件（找不到直接 500，不会调度一个起不来的命令），
    立即返回 JSON，再在 `delaySeconds` 后 `spawn` 并 `unref()`；
  - 重启到 Windows：先**同步等待** `windowsCommand` 结束，失败把 stderr 原样返回给对话框，
    成功才调度重启；
  - `?dry=1` 只校验：重启/关机检查可执行文件；Windows 跑只读的 `windowsCheckCommand`。
- **Client 半**（`client.js`）：注册到 `conversation.session.header.utilities` 槽位，
  一个 28px 圆形电源按钮 + 一个两份内容的弹窗（动作列表 / 确认步骤），
  文案走 `ctx.locale.register('powerButtons', { zh, en })`；
  弹窗用 `createPortal` 渲染到 `document.body`，避免被标题栏裁剪，实现 Esc、Tab 焦点循环、
  关闭后焦点回到触发按钮、10 秒请求超时；Windows 确认步骤打开时先做只读预检并显示结果。
  样式只用 `--dsw-*` 主题变量，跟随明暗主题与字号。

## 配置

在 `cordis.patch.yml` 的行上覆盖即可（`cordis.patch.yml` 里已给出注释示例）：

```yaml
- insert:
    - id: power-buttons
      name: '@local/power-buttons'
      config:
        rebootCommand: [systemctl, reboot]
        poweroffCommand: [systemctl, poweroff]
        windowsCommand: [sudo, '-n', /usr/local/bin/dsh-boot-windows]
        windowsCheckCommand: [sudo, '-n', /usr/local/bin/dsh-boot-windows, --check]
        delaySeconds: 3
```

`delaySeconds` 会被夹到 0–60 秒。命令第一项可以是绝对路径，也可以是在 `PATH` 里的命令名。
改完 Host 半的代码或配置后，插件需要重新加载（`index.js` 不会被 HMR 热替换）：

```bash
systemctl --user restart dsh-web.service   # 然后刷新页面
```

## 安全与限制

- 只在本机回环 GUI 上可用；需要已登录的浏览器 Cookie。
- 这台机器 `logind` 已允许当前用户免密重启/关机（`CanReboot` / `CanPowerOff` 均为 `yes`），
  所以重启/关机不需要 sudo；“重启到 Windows”单独走上面那条受限的 sudoers 规则。
- 面向 Linux + systemd + UEFI；Legacy BIOS 或没有 `efibootmgr` 的机器上该按钮会直接报错。
- 可执行文件预检失败会显示在确认框里；命令已经发出后 Systemd 才拒绝的情况只会写进 Host 日志
  （此时页面显示的是“已发送”）。
- 面向模型的 `system_reboot` / `system_cold_boot` 工具仍然归 Host 侧，本插件只做用户手动操作入口。
- `?dry=1` 只做校验，不调度任何命令（插件测试使用）。

## 测试

```bash
node --test test/                                   # Host 路由行为（9 个，用假命令，不碰真实电源）
POWER_BUTTONS_REACT_DIR=/path/to/node_modules \
  node --test test/                                 # 追加渲染冒烟测试（需要 react/react-dom 18+）
```

渲染测试用真实 React 渲染「关闭状态的按钮」和「每种弹窗状态」，用来抓那种在浏览器里
只会表现为「整个按钮消失」的渲染期异常（插槽错误边界会把抛错的条目替换成空节点）。

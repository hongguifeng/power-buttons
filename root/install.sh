#!/usr/bin/env bash
# One-time root setup for the power-buttons bundle:
#
#   sudo ./root/install.sh
#
# Installs /usr/local/bin/dsh-boot-windows and a NOPASSWD sudoers rule for the
# user who ran sudo, so the DSH web UI can set a one-shot Windows boot entry.
# Remove /etc/sudoers.d/dsh-boot-windows to revoke the permission; delete the
# script to uninstall.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "run this with sudo: sudo $0" >&2
  exit 1
fi

if [ ! -d /sys/firmware/efi ]; then
  echo "this machine is not booted in UEFI mode; nothing to install" >&2
  exit 1
fi

if ! command -v efibootmgr >/dev/null 2>&1; then
  echo "efibootmgr is not installed; run: sudo apt install efibootmgr" >&2
  exit 1
fi

user="${SUDO_USER:-}"
if [ -z "${user}" ] || [ "${user}" = "root" ]; then
  echo "SUDO_USER is empty: run it as the desktop user with sudo, not from a root shell" >&2
  exit 1
fi

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
target=/usr/local/bin/dsh-boot-windows
sudoers=/etc/sudoers.d/dsh-boot-windows

install -o root -g root -m 0755 "${here}/dsh-boot-windows" "${target}"

staged="$(mktemp)"
trap 'rm -f "${staged}"' EXIT
cat > "${staged}" <<EOF
# Set a one-shot Windows boot entry from the DSH web UI.
# Installed by ${here}/install.sh; delete this file to revoke the permission.
${user} ALL=(root) NOPASSWD: ${target}
EOF
install -o root -g root -m 0440 "${staged}" "${sudoers}"
visudo -cf "${sudoers}" >/dev/null

"${target}" --check

echo
echo "Installed for user ${user}."
echo "Test the unprivileged path (should print the available entry):"
echo "  sudo -n ${target} --check"

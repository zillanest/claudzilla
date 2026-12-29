import type { EngineInterface } from 'claude-code'

// margin's show-in-folder script, copied because each plugin is cached on its own.
export const SHOW_FOLDER_SH = [
  'case $1 in -*) set -- "./$1" "$2";; esac',
  'detach() { if command -v setsid >/dev/null 2>&1; then setsid -f "$@" </dev/null >/dev/null 2>&1; else nohup "$@" </dev/null >/dev/null 2>&1 & fi; }',
  'if [ "$(uname)" = Darwin ]; then',
  '  if [ -d "$1" ]; then exec open "$1"; else exec open -R "$1"; fi',
  'fi',
  'if grep -qi microsoft /proc/version 2>/dev/null && command -v explorer.exe >/dev/null 2>&1; then',
  '  w=$(wslpath -w "$1") || exit 1',
  '  if [ -d "$1" ]; then detach explorer.exe "$w"; else detach explorer.exe "/select,$w"; fi',
  '  exit 0',
  'fi',
  'if [ ! -d "$1" ] && command -v dbus-send >/dev/null 2>&1 && dbus-send --session --print-reply --reply-timeout=5000 --dest=org.freedesktop.FileManager1 /org/freedesktop/FileManager1 org.freedesktop.FileManager1.ShowItems array:string:"$2" string:"" >/dev/null 2>&1; then exit 0; fi',
  'if [ -d "$1" ]; then f=$1; else f=$(dirname "$1"); fi',
  'command -v xdg-open >/dev/null 2>&1 || exit 127',
  '[ -n "$DISPLAY$WAYLAND_DISPLAY" ] || exit 1',
  'detach xdg-open "$f"',
].join('\n')

export async function showFolder($: EngineInterface, folder: string): Promise<boolean> {
  const uri = `file://${folder.split('/').map(encodeURIComponent).join('/')}`
  const run = await $.process.run(['sh', '-c', SHOW_FOLDER_SH, 'sh', folder, uri]).catch(() => undefined)
  return run?.exitCode === 0
}

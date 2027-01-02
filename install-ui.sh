# Sourced by install.sh: runs the install steps and draws their checklist from the state files in one folder.
#   steps    one `<id>|<name>|<todo>` line per step
#   s.<id>   `<state>|<secs>|<result>`, state run, ok or warn; no file: the step waits
#   now      `<done>|<count>|<label>|<text>` for the running step, or `@<folder>|<count>|<verb>|` for side-by-side work;
#            a download adds `|<file or glob>|<total>|<exact|about>|<later bytes>|<fixed seconds>`
#   mark     touched when a download starts: a glob only picks files newer than it
#   ahead    a download is part of this run: the bottom line shows the time left
#   held     the steps' output while the checklist draws
#   small    the terminal got too small: plain lines from here
UI_G='' UI_M='' UI_D='' UI_T='' UI_Y='' UI_B='' UI_R='' UI_OFF='─'
UI_SPIN=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏)
UI_DIR='' UI_MODE=plain UI_PID='' UI_N=0 UI_SIZE='' UI_RESULT='' UI_STATE=ok UI_ID='' UI_T0=0 UI_OPENED=0
# The painter's numbers, from ui_measure: this download's bytes, the speeds in bytes per second, the time left.
UI_KEY='' UI_GOT='' UI_TOTAL=0 UI_SAMPLES='' UI_SPEED='' UI_SUM=0 UI_SECS=0 UI_GREW=0 UI_LATER=0 UI_FIXED=0 UI_END='' UI_ETA=''

# ui_mode <tty 0|1> <TERM> <charmap> <rows> <cols> <steps>: live needs 3 title lines, 3 per step and 3 for the end.
ui_mode() {
  if [ "$1" = 1 ] && [ "$2" != dumb ] && [ "$3" = UTF-8 ] && [ "${4:-0}" -ge $((6 + 3 * ${6:-0})) ] && [ "${5:-0}" -ge 60 ]
  then echo live; else echo plain; fi
}

ui_colours() {
  UI_G='' UI_M='' UI_D='' UI_T='' UI_Y='' UI_B='' UI_R='' UI_OFF='─'
  # Without colour the empty cells need their own glyph.
  [ -z "${NO_COLOR:-}" ] || return 0
  case ${COLORTERM:-} in
    truecolor|24bit) UI_G=$'\e[38;2;78;186;101m' UI_M=$'\e[38;2;128;130;134m' UI_D=$'\e[38;2;88;91;96m' UI_T=$'\e[38;2;86;182;194m' UI_Y=$'\e[38;2;229;192;123m' ;;
    *) UI_G=$'\e[38;5;71m' UI_M=$'\e[38;5;244m' UI_D=$'\e[38;5;240m' UI_T=$'\e[38;5;73m' UI_Y=$'\e[38;5;180m' ;;
  esac
  UI_B=$'\e[1m' UI_R=$'\e[0m' UI_OFF='━'
}

# ui_eta <bytes left> <bytes per second> <fixed seconds>: seconds into UI_ETA, rounded up to 5; empty without a speed.
ui_eta() {
  UI_ETA=''
  [ "$2" -gt 0 ] || return 0
  UI_ETA=$(( (($1 + $2 - 1) / $2 + $3 + 4) / 5 * 5 ))
}

# ui_measure <folder> <seconds passed>: the painter's once-a-second look at the download in `now`.
ui_measure() {
  local file='' total='' later fixed f k v best='' got='' last='' first='' keep='' whole='' bytes wait
  [ ! -f "$1/now" ] || IFS='|' read -r _ _ k _ file total _ later fixed < "$1/now" || :
  UI_SPEED=''
  if [ -n "$file" ]; then
    # a speed across two files would miss the first one's tail
    [ "$k|$file" = "$UI_KEY" ] || { UI_KEY="$k|$file" UI_GOT='' UI_SAMPLES=''; }
    local IFS=   # a glob with spaces in its folder stays one pattern
    for f in $file; do
      case $f in *.idx|*.rev|*.keep|*.mtimes) continue ;; esac
      [ -f "$f" ] || continue
      case $file in *'*'*) [ "$f" -nt "$1/mark" ] || continue ;; esac
      if [ -z "$best" ] || [ "$f" -nt "$best" ]; then best=$f; fi
    done
    unset IFS
    # git renames the file under us: a failed count keeps the last one
    [ -z "$best" ] || got=$({ wc -c < "$best"; } 2>/dev/null) || got=''
    [ -z "$got" ] || [ $((got)) -lt "${UI_GOT:-0}" ] || UI_GOT=$((got))
    case $total in
      *[!0-9]*)  # curl's header file: after redirects the last length is the file's
        f=$total total=0
        [ ! -f "$f" ] || while IFS=': ' read -r k v; do
          case $k in [Cc]ontent-[Ll]ength) v=${v%$'\r'}; case $v in ''|*[!0-9]*) ;; *) total=$((10#$v)) ;; esac ;; esac
        done < "$f" ;;
    esac
    UI_TOTAL=$total UI_LATER=$later UI_FIXED=$fixed UI_END=$2
    # finished: all of it is there, or git has renamed its temp pack
    case $best in *.pack) whole=1 ;; esac
    [ "$total" = 0 ] || [ "${UI_GOT:-0}" -lt "$total" ] || whole=1
    # the growth over the last 3 seconds; an empty file is still connecting
    if [ -n "$got" ] && [ "${UI_GOT:-0}" -gt 0 ]; then
      for v in $UI_SAMPLES; do last=$v; done
      [ -n "$last" ] || UI_GREW=$2
      # the run's average counts only the seconds in which a download grew
      if [ -n "$last" ] && [ "$UI_GOT" -gt "${last#*:}" ]; then
        UI_SUM=$((UI_SUM + UI_GOT - ${last#*:})) UI_SECS=$((UI_SECS + $2 - ${last%:*})) UI_GREW=$2
      fi
      for v in $UI_SAMPLES "$2:$UI_GOT"; do
        [ "${v%:*}" -ge $(($2 - 3)) ] || continue
        [ -n "$first" ] || first=$v
        keep="$keep $v"
      done
      UI_SAMPLES=$keep
      if [ "$2" -gt "${first%:*}" ] && [ "$UI_GOT" -gt "${first#*:}" ]; then
        UI_SPEED=$(( (UI_GOT - ${first#*:}) / ($2 - ${first%:*}) ))
      fi
    fi
  fi
  [ -n "$UI_END" ] || return 0
  bytes=$UI_LATER k=0
  [ "$UI_SECS" = 0 ] || k=$((UI_SUM / UI_SECS))   # between downloads and while connecting
  if [ -n "$file" ] && [ -z "$whole" ]; then
    [ "$UI_TOTAL" -le "${UI_GOT:-0}" ] || bytes=$((bytes + UI_TOTAL - ${UI_GOT:-0}))
    k=${UI_SPEED:-$k}
    # stalled: no speed says how long it will take
    [ -z "$got" ] || [ "${UI_GOT:-0}" = 0 ] || [ $(($2 - UI_GREW)) -le 3 ] || { UI_ETA=''; return 0; }
  fi
  wait=$((UI_FIXED - ($2 - UI_END))); [ "$wait" -ge 1 ] || wait=1
  [ "$bytes" -gt 0 ] || k=1   # nothing left to fetch: the fixed seconds need no speed
  ui_eta "$bytes" "$k" "$wait"
}

# ui_frame <folder> <tick> <seconds passed>: 3 lines per step and the bottom line. Text is cut to stay under 60 columns.
ui_frame() {
  local id name todo state secs res done count label text file kind on off c mark out='' f n more verb got amount steps="$1/steps"
  [ -f "$steps" ] || steps=/dev/null
  while IFS='|' read -r id name todo || [ -n "$id" ]; do
    state='' secs='' res=''
    [ ! -f "$1/s.$id" ] || IFS='|' read -r state secs res < "$1/s.$id" || :
    case $state in
      '') printf -v c '\e[2K  %s·  %s\e[K\n\e[2K     %s%s\e[K\n\n' "$UI_D" "${name:0:44}" "${todo:0:54}" "$UI_R" ;;
      run)
        done=0 count=0 label='' text='' file='' kind=''
        [ ! -f "$1/now" ] || IFS='|' read -r done count label text file _ kind _ < "$1/now" || :
        case $done in
          @*)  # counted here: the main process is blocked while the jobs run
            f=${done#@} verb=$label done=0 label='' more='' n=0
            for text in "$f"/*.rc; do [ ! -e "$text" ] || done=$((done + 1)); done
            for text in "$f"/*.log; do
              [ -e "$text" ] && [ ! -e "${text%.log}.rc" ] && [ "$n" -lt 4 ] || continue
              n=$((n + 1)); text=${text##*/}; text=${text%.log}; text=${text%@*}
              if [ -z "$label" ]; then label=$text; else more="$more, $text"; fi
            done
            text=''; [ -z "$label" ] || text="$verb${more:+, with ${more#, }}" ;;
        esac
        done=${done:-0} count=${count:-0}
        mark=''   # nothing counted yet: no bar and no count
        if [ "$count" -gt 0 ]; then
          on=$((done * 16 / count)); [ "$on" -le 16 ] || on=16
          printf -v off '%*s' $((16 - on)) ''; printf -v on '%*s' "$on" ''
          printf -v mark '%s%s%s%s%s  %s%s/%s%s' "$UI_T" "${on// /━}" "$UI_D" "${off// /$UI_OFF}" "$UI_R" "$UI_M" "$done" "$count" "$UI_R"
        fi
        # The item line: a label of 16 or more still keeps a space before its text.
        if [ -z "$file" ]; then
          printf -v text '%-15s %s' "$label" "$text"
          printf -v text '%s%s%s' "${text:0:16}" "$UI_M" "${text:16:38}"
        else
          # A download: its bar is built apart from the cut text, which would cut an escape code.
          got=''; [ "$UI_KEY" != "$label|$file" ] || got=$UI_GOT
          printf -v label '%-15s ' "${label:0:15}"
          if [ "${got:-0}" = 0 ]; then text="$label${UI_M}connecting"
          else
            n=$(( (got + 50000) / 100000 )); amount="$((n / 10)).$((n % 10))"; f=''
            if [ "$UI_TOTAL" = 0 ]; then amount="$amount MB so far"
            else
              on=$((got * 16 / UI_TOTAL)); [ "$on" -le 16 ] || on=16
              printf -v off '%*s' $((16 - on)) ''; printf -v on '%*s' "$on" ''
              f="$UI_T${on// /━}$UI_D${off// /$UI_OFF}$UI_R  "
              if [ "$kind" = exact ]; then n=$(( (UI_TOTAL + 50000) / 100000 )); amount="$amount of $((n / 10)).$((n % 10)) MB"
              else amount="$amount of about $(( (UI_TOTAL + 500000) / 1000000 )) MB"; fi
            fi
            text="$label$f$UI_M${amount:0:20}"
          fi
        fi
        printf -v c '\e[2K  %s%s%s  %s%-16s%s%s\e[K\n\e[2K     %s%s\e[K\n\n' \
          "$UI_T" "${UI_SPIN[$2 % 10]}" "$UI_R" "$UI_B" "${name:0:16}" "$UI_R" "$mark" "$text" "$UI_R" ;;
      *)
        mark=✓; c=$UI_G; [ "$state" != warn ] || { mark='!'; c=$UI_Y; }
        if [ "$secs" = 0 ]; then secs='<1 s'; else secs="$secs s"; fi
        printf -v c '\e[2K  %s%s%s  %s%-44s%s%s%6s%s\e[K\n\e[2K     %s%s%s\e[K\n\n' "$c" "$mark" "$UI_R" "$UI_B" "${name:0:44}" "$UI_R" "$UI_M" "$secs" "$UI_R" "$UI_M" "${res:0:54}" "$UI_R" ;;
    esac
    out+=$c
  done < "$steps"
  text="$3 s passed"
  if [ -e "$1/ahead" ]; then
    if [ -z "$UI_ETA" ]; then text="$text   working out the time left"
    else
      text="$text   about $UI_ETA s left"
      if [ -n "$UI_SPEED" ]; then n=$(( (UI_SPEED + 50000) / 100000 )); text="$text   $((n / 10)).$((n % 10)) MB/s"; fi
    fi
  fi
  printf '%s\e[2K  %s%s%s\n' "$out" "$UI_M" "${text:0:57}" "$UI_R"
}

ui_size() { stty size 2>/dev/null </dev/tty || :; }

# ui_open <id|name|todo>...: picks the mode, makes the folder and starts the painter when live. Uses UI_VERSION.
ui_open() {
  local rows='' cols='' tty=0
  exec 7>&1 8>&2   # the abort text must reach the terminal from inside a redirected step
  trap 'exit 130' INT; trap 'exit 143' TERM
  trap 'UI_RC=$?; ui_abort; exit $((UI_RC ? UI_RC : 1))' EXIT
  UI_DIR=$(mktemp -d); UI_N=$# UI_MODE=plain UI_OPENED=$SECONDS
  printf '%s\n' "$@" > "$UI_DIR/steps"; : > "$UI_DIR/held"
  [ ! -t 1 ] || tty=1
  read -r rows cols <<<"$(ui_size)" || :
  UI_MODE=$(ui_mode "$tty" "${TERM:-}" "$(locale charmap 2>/dev/null || :)" "$rows" "$cols" "$UI_N")
  [ "$UI_MODE" = live ] || return 0
  UI_SIZE="$rows $cols"
  ui_colours
  printf '\e[?25l\n  %sclaudzilla%s %s%s%s\n\n' "$UI_B" "$UI_R" "$UI_M" "${UI_VERSION:-}" "$UI_R"
  ui_paint 7>&- 8>&- & UI_PID=$!
  # A TERM sent before the painter's trap is set would kill it without its last frame.
  while [ ! -e "$UI_DIR/ready" ] && kill -0 "$UI_PID" 2>/dev/null; do sleep .01; done
}

# The background painter: a frame, a short sleep, again. TERM: one last frame, then the bottom line goes.
ui_paint() {
  local stop='' last='' tick=0 up=0 start=$UI_OPENED checked=$SECONDS now winch=''
  trap 'stop=1' TERM; trap 'winch=1' WINCH
  : > "$UI_DIR/ready"
  while kill -0 $$ 2>/dev/null; do
    last=$stop
    if [ "$SECONDS" != "$checked" ]; then
      checked=$SECONDS winch=1
      ui_measure "$UI_DIR" $((SECONDS - start))
    fi
    if [ -n "$winch" ]; then
      winch=''; now=$(ui_size)
      if [ -n "$now" ] && [ "$now" != "$UI_SIZE" ]; then
        UI_SIZE=$now
        if [ "$(ui_mode 1 "${TERM:-}" UTF-8 ${now% *} ${now#* } "$UI_N")" != live ]; then
          [ "$up" = 0 ] || printf '\r\e[1A\e[2K'
          : > "$UI_DIR/small"; return 0
        fi
        up=0   # a fresh frame below: the old one may have wrapped
      fi
    fi
    [ "$up" = 0 ] || printf '\r\e[%dA' "$up"
    ui_frame "$UI_DIR" "$tick" $((SECONDS - start))
    up=$((3 * UI_N + 1)) tick=$((tick + 1))
    [ -z "$last" ] || break
    sleep .1
  done
  printf '\r\e[1A\e[2K'
}

ui_stop() {
  [ -n "$UI_PID" ] || return 0
  kill -TERM "$UI_PID" 2>/dev/null || :
  wait "$UI_PID" 2>/dev/null || :
  UI_PID=''
}

# The terminal got too small to draw: everything from here is plain.
ui_check() {
  [ "$UI_MODE" = live ] && [ -e "$UI_DIR/small" ] || return 0
  ui_stop; printf '\e[?25h'; cat "$UI_DIR/held"; : > "$UI_DIR/held"
  UI_MODE=plain UI_B='' UI_R='' UI_T=''
}

# ui_hold <command>: its output waits for the end while the checklist draws. A plain call, so set -e stays on inside.
ui_hold() {
  if [ "$UI_MODE" = live ]; then "$@" >>"$UI_DIR/held" 2>&1; else "$@"; fi
}

# ui_step <id> <function> [args]: runs the function and ends the step with UI_RESULT and UI_STATE.
ui_step() {
  local i name
  UI_ID=$1 UI_RESULT='' UI_STATE=ok UI_T0=$SECONDS; shift
  ui_check
  : > "$UI_DIR/now"   # the last step's count and side-by-side folder are not this step's
  printf 'run||\n' > "$UI_DIR/s.$UI_ID"
  ui_hold "$@"
  ui_check
  printf '%s|%s|%s\n' "$UI_STATE" $((SECONDS - UI_T0)) "$UI_RESULT" > "$UI_DIR/s.$UI_ID"
  [ "$UI_MODE" = plain ] || return 0
  while IFS='|' read -r i name _; do [ "$i" != "$UI_ID" ] || break; done < "$UI_DIR/steps"
  if [ "$UI_STATE" = ok ]; then echo "ok $name: $UI_RESULT"; else echo "!! $name: $UI_RESULT"; fi
}

# ui_item <done> <count> <label> [text]
ui_item() { printf '%s|%s|%s|%s\n' "$1" "$2" "$3" "${4:-}" > "$UI_DIR/now"; }
# ui_load <done> <count> <label> <file or glob> <total bytes or header file> <exact|about> <later bytes> <fixed seconds>
# Only says what to watch: the main process is blocked while the download runs, so the painter measures.
ui_load() {
  [ "$UI_MODE" = live ] || return 0
  : > "$UI_DIR/mark"
  printf '%s|%s|%s||%s|%s|%s|%s|%s\n' "$@" > "$UI_DIR/now"
}
# ui_jobs <folder> <count> [verb]: side_by_side's folder, counted by the painter
ui_jobs() { printf '@%s|%s|%s|\n' "$1" "$2" "${3:-installing}" > "$UI_DIR/now"; }

ui_end() { rm -rf "$UI_DIR"; trap - EXIT INT TERM; }

# ui_close <ok|warn> <headline> <hint>: nothing to print when plain.
ui_close() {
  local c mark=✓
  ui_stop
  if [ "$UI_MODE" = live ]; then
    c=$UI_G; [ "$1" = ok ] || { c=$UI_Y mark='!'; }
    [ ! -s "$UI_DIR/held" ] || { cat "$UI_DIR/held"; echo; }
    printf '  %s%s%s  %s%s\n     %s\n\e[?25h' "$c" "$UI_B" "$mark" "$2" "$UI_R" "$3"
  fi
  ui_end
}

# Held output and the error, then the cursor comes back.
ui_abort() {
  # The terminal may be gone: no print may stop the cleanup.
  set +e; trap '' INT TERM HUP PIPE
  ui_stop
  cat "$UI_DIR/held" >&7
  echo "claudzilla: install stopped - run install.sh again to continue" >&8
  [ "$UI_MODE" != live ] || printf '\e[?25h' >&7
  ui_end
}

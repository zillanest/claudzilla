import type { Register } from 'claude-code'

export const register: Register = on => {
  on('ui.render', { component: 'StatusLine' }, ($, e, next) => next(e))
}

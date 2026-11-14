import { useEffect, useRef } from 'react'

/** Runs `fn` now and every `ms` while `enabled`. */
export function useInterval(fn, ms, enabled = true) {
  const saved = useRef(fn)
  saved.current = fn
  useEffect(() => {
    if (!enabled) return
    saved.current()
    const timer = setInterval(() => saved.current(), ms)
    return () => clearInterval(timer)
  }, [ms, enabled])
}

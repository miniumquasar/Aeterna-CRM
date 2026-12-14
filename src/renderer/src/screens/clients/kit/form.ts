/**
 * The error state every client form keeps: one message per field the main
 * process named, and one for a refusal that names none.
 */
import { useCallback, useState } from 'react'
import { refusedField } from './ui'

export interface FormErrors {
  errors: Record<string, string>
  problem: string | null
  /** Shows a refusal under its field (or above the buttons). Returns the field it named. */
  fail: (error: unknown) => string | null
  /** Clears one field's message as the person changes it. */
  clear: (field: string) => void
  reset: () => void
}

export function useFormErrors(): FormErrors {
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const fail = useCallback((error: unknown): string | null => {
    const { field, message } = refusedField(error)
    if (field) {
      setErrors({ [field]: message })
      setProblem(null)
    } else {
      setErrors({})
      setProblem(message)
    }
    return field
  }, [])
  const clear = useCallback((field: string) => {
    setErrors((e) => {
      if (!(field in e)) return e
      const next = { ...e }
      delete next[field]
      return next
    })
    setProblem(null)
  }, [])
  const reset = useCallback(() => {
    setErrors({})
    setProblem(null)
  }, [])
  return { errors, problem, fail, clear, reset }
}

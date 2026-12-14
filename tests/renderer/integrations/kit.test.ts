/**
 * The assistant's words on the screens (screens/assistant/kit.tsx): each
 * state in a sentence, download progress in words and as a fraction, and
 * sizes as people read them.
 */
import { describe, expect, it } from 'vitest'
import type { AiPullProgress } from '@shared/contracts/integrations'
import { aiStateText, bytesText, pullFraction, pullText } from '@renderer/screens/assistant/kit'

const pull = (over: Partial<AiPullProgress>): AiPullProgress => ({ model: 'llama3.1:8b', status: 'pulling abc', completed: null, total: null, done: false, error: null, ...over })

describe('the assistant’s words', () => {
  it('says each state in a sentence', () => {
    expect(aiStateText({ state: 'ready', model: 'llama3.1:8b' })).toBe('Ready. The model “llama3.1:8b” runs on this computer, and nothing you ask leaves it.')
    expect(aiStateText({ state: 'no_model', model: 'phi3' })).toBe('Ollama is running, but the model “phi3” isn’t on this computer yet.')
    expect(aiStateText({ state: 'not_running', model: 'x' })).toBe('Ollama is installed on this computer, but it isn’t running.')
    expect(aiStateText({ state: 'not_installed', model: 'x' })).toBe('The assistant runs on Ollama, which isn’t installed on this computer yet.')
    expect(aiStateText({ state: 'not_verified', model: 'x' })).toBe('A program is answering on the assistant’s address, but it couldn’t be confirmed as Ollama, so nothing is sent to it.')
  })

  it('writes sizes and download progress as people read them', () => {
    expect(bytesText(4_900_000_000)).toBe('4.9 GB')
    expect(bytesText(52_000_000)).toBe('52 MB')
    expect(bytesText(800)).toBe('1 KB')
    expect(bytesText(null)).toBe('')
    expect(pullText(pull({ completed: 1_200_000_000, total: 4_900_000_000 }))).toBe('Downloading “llama3.1:8b”: 1.2 GB of 4.9 GB (24%)')
    expect(pullText(pull({ status: 'pulling manifest' }))).toBe('Downloading “llama3.1:8b”: pulling manifest…')
    expect(pullText(pull({ done: true, status: 'Downloaded' }))).toBe('“llama3.1:8b” is downloaded.')
    expect(pullText(pull({ done: true, status: 'Cancelled' }))).toBe('Download cancelled.')
    expect(pullText(pull({ done: true, status: 'Failed', error: 'No such model.' }))).toBe('No such model.')
    expect(pullFraction(pull({ completed: 250, total: 1000 }))).toBe(0.25)
    expect(pullFraction(pull({}))).toBeNull()
  })
})

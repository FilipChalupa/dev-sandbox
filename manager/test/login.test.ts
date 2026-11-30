import { describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { account, loginUrl } from '../src/login.js'

async function claudeDir(credentials: unknown, email = 'a@example.com') {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-test-'))
	await fs.writeFile(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email } }))
	if (credentials !== undefined) await fs.writeFile(path.join(dir, '.credentials.json'), JSON.stringify(credentials))
	return dir
}

describe('account', () => {
	it('is logged in with a token', async () => {
		const dir = await claudeDir({ claudeAiOauth: { accessToken: 'sk-a', refreshToken: 'sk-r', expiresAt: 1 } })
		expect(await account(dir)).toEqual({ ok: true, detail: 'a@example.com' })
	})
	it('is not logged in when the CLI emptied the tokens of an expired login', async () => {
		const dir = await claudeDir({ claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0 } })
		expect(await account(dir)).toEqual({ ok: false, detail: 'a@example.com' })
	})
	it('is not logged in without credentials', async () => {
		expect((await account(await claudeDir(undefined))).ok).toBe(false)
		expect((await account(path.join(os.tmpdir(), 'no-such-claude-dir'))).ok).toBe(false)
	})
})

// What `claude auth login --claudeai` 2.1.x prints in a 120-column terminal.
const short = 'https://claude.ai/oauth/authorize?z-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd'
const printed = (url: string) =>
	'Opening browser to sign in\u2026\r\n' +
	"If the browser didn't open, visit:\r\n" +
	`\x1b]8;;${url}\x07\x1b[94m${url}\x1b[39m\x1b]8;;\x07\r\n` +
	'Paste code here if prompted > '

describe('loginUrl', () => {
	it('takes the hyperlink target, not the prompt under it', () => {
		expect(loginUrl(printed(short))).toBe(short)
	})
	it('does not glue the prompt to a link printed without a hyperlink', () => {
		const plain = printed(short).replace(/\x1b\]8;;[^\x07]*\x07/g, '')
		expect(loginUrl(plain)).toBe(short)
	})
	it('joins a long link wrapped by the terminal', () => {
		const long = 'https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a&response_type=code&redirect_uri=https%3A%2F%2Fexample.com&scope=user%3Aprofile&state=' + 'x'.repeat(80)
		const wrapped = "If the browser didn't open, visit:\r\n" + long.slice(0, 120) + '\r\n' + long.slice(120) + '\r\n\r\nPaste code here if prompted > '
		expect(loginUrl(wrapped)).toBe(long)
	})
	it('waits until the link is printed whole', () => {
		const out = printed(short)
		expect(loginUrl(out.slice(0, out.indexOf(short) + 20))).toBe('')
		expect(loginUrl("visit:\r\n" + short.slice(0, 40))).toBe('')
	})
})

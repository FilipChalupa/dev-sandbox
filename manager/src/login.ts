// Claude login without a terminal: run `claude auth login` in the sandbox,
// show the person the OAuth link, and pass the code they paste back in.
import fs from 'node:fs/promises'
import path from 'node:path'
import { exec } from './docker.js'

// Who is logged in, read from the shared Claude config dir. When a refresh
// fails for good (the login expired), the CLI keeps .credentials.json but
// empties its tokens, and .claude.json keeps the email: only a token counts.
export async function account(claudeDir: string) {
	try {
		const cfg = JSON.parse(await fs.readFile(path.join(claudeDir, '.claude.json'), 'utf8'))
		const creds = JSON.parse(await fs.readFile(path.join(claudeDir, '.credentials.json'), 'utf8'))
		const email: string = cfg?.oauthAccount?.emailAddress ?? ''
		const oauth = creds?.claudeAiOauth
		return { ok: Boolean(email && (oauth?.refreshToken || oauth?.accessToken)), detail: email }
	} catch {
		return { ok: false, detail: '' }
	}
}

type Session = {
	url: string
	raw: string
	output: string
	done: boolean
	error: string
	stream?: Awaited<ReturnType<typeof exec>>
	startedAt: number
}

const sessions = new Map<string, Session>()

const stripAnsi = (s: string) =>
	s
		.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
		.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
		.replace(/\r/g, '')

// The OAuth link from the raw CLI output, or '' until a whole one is there.
// The CLI marks it as a terminal hyperlink (OSC 8), whose target is the link
// in one piece. Without that, the printed text is read: a long link may be
// wrapped, so a following line is joined only while it carries on the link
// (no spaces in it), never the prompt printed under it ("Paste code here").
export function loginUrl(raw: string) {
	const osc = raw.match(/\x1b\]8;[^;\x07\x1b]*;(https:\/\/[^\x07\x1b]*oauth[^\x07\x1b]*)(?:\x07|\x1b\\)/)
	if (osc) return osc[1]
	const lines = stripAnsi(raw).split('\n')
	const i = lines.findIndex((l) => /https:\/\/\S*oauth/.test(l))
	if (i < 0 || i === lines.length - 1) return ''
	let url = lines[i].slice(lines[i].search(/https:\/\//)).trim()
	if (/\s/.test(url)) return url.split(/\s/)[0]
	for (let j = i + 1; j < lines.length; j++) {
		const next = lines[j].trim()
		if (!next || !/^[A-Za-z0-9\-._~%!$&'()*+,;=:@/?#[\]]+$/.test(next)) break
		// The last line is still being printed: wait to see where it goes.
		if (j === lines.length - 1) return ''
		url += next
	}
	return url
}

export function status(name: string) {
	const s = sessions.get(name)
	if (!s) return null
	const tail = s.output.slice(-300)
	return {
		url: s.url,
		done: s.done,
		success: /Login successful|Logged in as|logged in/i.test(s.output),
		error: s.error,
		invalidCode: /Invalid code/i.test(tail),
		output: s.output.slice(-2000),
	}
}

export async function start(name: string) {
	const old = sessions.get(name)
	if (old && !old.done && Date.now() - old.startedAt < 10 * 60_000) return status(name)
	old?.stream?.stream.end()
	const s: Session = { url: '', raw: '', output: '', done: false, error: '', startedAt: Date.now() }
	sessions.set(name, s)
	try {
		s.stream = await exec(name, ['claude', 'auth', 'login', '--claudeai'], 120, 40)
	} catch (e) {
		s.done = true
		s.error = e instanceof Error ? e.message : String(e)
		return status(name)
	}
	s.stream.stream.on('data', (chunk: Buffer) => {
		// Escape sequences may be split between chunks: strip the whole output.
		s.raw += chunk.toString('utf8')
		s.output = stripAnsi(s.raw)
		if (!s.url) s.url = loginUrl(s.raw)
	})
	s.stream.stream.on('end', () => {
		s.done = true
	})
	// Give the CLI a moment to print the link.
	for (let i = 0; i < 60 && !s.url && !s.done; i++) await new Promise((r) => setTimeout(r, 250))
	return status(name)
}

export function code(name: string, value: string) {
	const s = sessions.get(name)
	if (!s?.stream || s.done) throw new Error('No login in progress')
	s.stream.stream.write(value.trim() + '\r')
	return status(name)
}

export function cancel(name: string) {
	const s = sessions.get(name)
	s?.stream?.stream.end()
	sessions.delete(name)
}

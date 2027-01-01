// Scheduled job: counts votes, applies results and writes data.json for the site.
import { readFileSync, writeFileSync } from 'node:fs';
import { github } from './lib/github.js';
import { tally } from './lib/tally.js';

const repo = process.env.GITHUB_REPOSITORY, token = process.env.GITHUB_TOKEN;
if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are required.');
const gh = github({ repo, token });
const { open, errors } = await tally({ gh, rules: JSON.parse(readFileSync('rules.json', 'utf8')) });
writeFileSync('data.json', JSON.stringify({ open, unsuccessful: await gh.unsuccessful(), voted: await gh.votedCommits() }));
if (errors.length) process.exitCode = 1;

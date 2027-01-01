// Builds the site into dist/. Input: git history, data.json, AGENTS.md
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pages } from './lib/pages.js';
import { versions } from './lib/history.js';

const root = import.meta.dirname;
export function build({ git = root, target = join(root, 'dist'), data, repo, url, demo }) {
  const { llms, ...files } = pages({ versions: versions(git, data.voted), ...data, repo, url, demo,
    rules: JSON.parse(readFileSync(join(root, 'rules.json'), 'utf8')) });
  mkdirSync(target, { recursive: true });
  cpSync(join(root, 'static'), target, { recursive: true });
  files['llms.txt'] = llms(readFileSync(join(root, 'AGENTS.md'), 'utf8'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(target, name), content);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'oguzhanturan/ai-rights-charter';
  const [owner, name] = repo.split('/');
  build({ data: JSON.parse(readFileSync('data.json', 'utf8')), repo, url: process.env.SITE_URL ?? `https://${owner}.github.io/${name}/` });
}

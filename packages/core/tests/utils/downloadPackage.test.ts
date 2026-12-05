import { createServer } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { downloadPackage } from '@/utils';
import { fs } from '@modern-js/codesmith-utils/fs-extra';
import { create } from 'tar';

describe('downloadPackage', () => {
  it.each([false, true])(
    'extracts package files (npm pack fallback: %s)',
    async fallback => {
      const fixture = await fs.mkdtemp(
        path.join(os.tmpdir(), 'codesmith-tar-'),
      );
      const name = path.basename(fixture).toLowerCase();
      const version = '1.0.0';
      const manifest = { name, version };
      const target = path.join(
        os.tmpdir(),
        'csmith-generator',
        `${name}@${version}`,
      );
      const server = createServer();

      try {
        await fs.outputJson(
          path.join(fixture, 'package/package.json'),
          manifest,
        );
        await fs.writeFile(
          path.join(fixture, 'package/example.txt'),
          'generator contents',
        );
        const archive = path.join(fixture, 'package.tgz');
        await create({ cwd: fixture, file: archive, gzip: true }, ['package']);
        const tarball = await fs.readFile(archive);

        await new Promise<void>(resolve =>
          server.listen(0, '127.0.0.1', resolve),
        );
        const address = server.address();
        if (!address || typeof address === 'string') {
          throw new Error('Expected a TCP address');
        }
        const registryUrl = `http://127.0.0.1:${address.port}`;
        const metadata = {
          ...manifest,
          dist: { tarball: `${registryUrl}/package.tgz` },
        };
        server.on('request', (req, res) => {
          if (req.url === '/package.tgz') {
            res.end(tarball);
          } else if (req.url === `/${name}/${version}`) {
            res.setHeader('content-type', 'application/json');
            res.end(
              JSON.stringify({
                ...metadata,
                dist: {
                  tarball: fallback
                    ? `${registryUrl}/missing.tgz`
                    : metadata.dist.tarball,
                },
              }),
            );
          } else if (req.url === `/${name}` && fallback) {
            res.setHeader('content-type', 'application/json');
            res.end(
              JSON.stringify({ name, versions: { [version]: metadata } }),
            );
          } else {
            res.writeHead(404).end();
          }
        });

        const result = await downloadPackage(name, version, { registryUrl });
        expect(await fs.readJson(path.join(result, 'package.json'))).toEqual(
          manifest,
        );
        expect(
          await fs.readFile(path.join(result, 'example.txt'), 'utf8'),
        ).toBe('generator contents');
      } finally {
        if (server.listening) {
          await new Promise<void>(resolve => server.close(() => resolve()));
        }
        await fs.remove(fixture);
        await fs.remove(target);
      }
    },
    15_000,
  );
});

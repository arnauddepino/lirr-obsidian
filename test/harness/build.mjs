import esbuild from 'esbuild'
await esbuild.build({ entryPoints: ['test/harness/scenario.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'test/harness/out.mjs', packages: 'external', alias: { obsidian: './test/harness/fake-obsidian.ts' }, nodePaths: [], logLevel: 'warning' })

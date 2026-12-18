const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const esbuild = require('esbuild');

async function main() {
  const rootDir = path.resolve(__dirname, '..');
  const entryPath = path.join(rootDir, 'src', 'index.ts');
  const distDir = path.join(rootDir, 'dist');
  const releaseDir = path.join(rootDir, 'release');
  const bundlePath = path.join(distDir, 'poker.bundle.cjs');
  const seaConfigPath = path.join(distDir, 'sea-config.json');
  const binaryName = process.platform === 'win32' ? 'poker.exe' : 'poker';
  const outputPath = path.join(releaseDir, binaryName);

  fs.mkdirSync(distDir, { recursive: true });
  fs.mkdirSync(releaseDir, { recursive: true });

  await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundlePath,
    minify: true,
    sourcemap: false,
    logLevel: 'info',
  });

  fs.rmSync(outputPath, { force: true });

  const seaConfig = {
    main: bundlePath,
    mainFormat: 'commonjs',
    output: outputPath,
    disableExperimentalSEAWarning: true,
    useCodeCache: true,
    execArgv: ['--no-deprecation'],
    execArgvExtension: 'none',
  };
  fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2) + '\n', 'utf8');

  const result = spawnSync(process.execPath, ['--build-sea', seaConfigPath], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  if (result.error) {
    console.error(`Failed to invoke Node.js SEA builder: ${result.error.message}`);
    process.exit(1);
  }

  if (result.status !== 0) {
    console.error(
      `node --build-sea failed (exit code ${result.status ?? 'unknown'}). Note: Node.js v25.5+ with --build-sea support is required.`,
    );
    process.exit(result.status || 1);
  }

  if (!fs.existsSync(outputPath)) {
    console.error(`Expected output executable was not created: ${outputPath}`);
    process.exit(1);
  }

  if (process.platform === 'darwin') {
    const signResult = spawnSync('codesign', ['--sign', '-', '--force', outputPath], {
      cwd: rootDir,
      stdio: 'inherit',
    });
    if (signResult.error || signResult.status !== 0) {
      console.error('Failed to ad-hoc sign macOS executable.');
      process.exit(signResult.status || 1);
    }
  }

  const sizeMb = (fs.statSync(outputPath).size / (1024 * 1024)).toFixed(1);
  console.log(`Packaged standalone executable: ${outputPath} (${sizeMb} MB)`);
}

main().catch((err) => {
  console.error('Packaging failed:', err);
  process.exit(1);
});

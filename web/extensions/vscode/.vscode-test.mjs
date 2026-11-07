import { defineConfig } from '@vscode/test-cli';
import { copyFileSync, mkdirSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const repository = resolve(here, '../../..');
const workspace = join(here, '.vscode-test', 'workspace');
const cell = ['5.64 0 0', '0 5.64 0', '0 0 5.64'];
const sodium = ['0 0 0', '0 0.5 0.5', '0.5 0 0.5', '0.5 0.5 0'];
const chlorine = ['0.5 0.5 0.5', '0.5 0 0', '0 0.5 0', '0 0 0.5'];
const fractional = [...sodium, ...chlorine];

function extxyzFrame(shift) {
	const atoms = fractional.map((site, index) => {
		const xyz = site.split(' ').map(value => (Number(value) * 5.64 + shift).toFixed(4));
		return `${index < 4 ? 'Na' : 'Cl'} ${xyz.join(' ')}`;
	});
	return [8, `Lattice="${cell.join(' ')}" Properties=species:S:1:pos:R:3 pbc="T T T"`, ...atoms].join('\n');
}

mkdirSync(join(workspace, '.vscode'), { recursive: true });
copyFileSync(join(repository, 'sample_data', 'Al_0co2-1.cif'), join(workspace, 'Al_0co2-1.cif'));
writeFileSync(join(workspace, 'POSCAR'), ['NaCl', '1.0', ...cell, 'Na Cl', '4 4', 'Direct', ...fractional, ''].join('\n'));
writeFileSync(join(workspace, 'run.extxyz'), [extxyzFrame(0), extxyzFrame(0.05), ''].join('\n'));
writeFileSync(
	join(workspace, 'XDATCAR'),
	['NaCl', '1.0', ...cell, 'Na Cl', '4 4', 'Direct configuration= 1', ...fractional, 'Direct configuration= 2', ...fractional, ''].join('\n')
);
writeFileSync(
	join(workspace, '.vscode', 'settings.json'),
	JSON.stringify({ 'python.defaultInterpreterPath': process.env.CAVITAS_TEST_PYTHON ?? 'python3' }, null, 2)
);

export default defineConfig({
	files: 'out/test/**/*.test.js',
	workspaceFolder: workspace,
	installExtensions: ['ms-python.python'],
	env: { PYTHONPATH: repository, OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1' },
	launchArgs: ['--ozone-platform=headless', '--disable-gpu'],
	mocha: { timeout: 180000 }
});

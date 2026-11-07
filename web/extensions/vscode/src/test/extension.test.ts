import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';

const SAMPLES = ['Al_0co2-1.cif', 'POSCAR', 'run.extxyz', 'XDATCAR'];

async function servedAddress(served: Map<string, string>, file: string): Promise<string> {
	for (let attempt = 0; attempt < 240; attempt++) {
		const address = served.get(file);
		if (address) {
			return address;
		}
		await new Promise(resolve => setTimeout(resolve, 500));
	}
	throw new Error(`${file} was not served within two minutes`);
}

suite('cavitas View editor', () => {
	SAMPLES.forEach((name, index) => {
		test(`opens ${name}`, async () => {
			const port = Number(process.env.CAVITAS_TEST_PORT ?? 0);
			await vscode.workspace.getConfiguration('cavitas').update('port', port && port + index, vscode.ConfigurationTarget.Global);
			const extension = vscode.extensions.getExtension<{ served: Map<string, string> }>('cavitas.cavitas-vscode');
			const api = await extension!.activate();
			const folder = vscode.workspace.workspaceFolders![0].uri.fsPath;
			const file = path.join(folder, name);
			await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file));
			const page = await (await fetch(await servedAddress(api.served, file))).text();
			assert.ok(page.includes('cavitas'), `${name}: the served page is not a cavitas View`);
		});
	});
});

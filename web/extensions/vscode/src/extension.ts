import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';

const SERVE = `
import sys
import cavitas

path, trajectory, port = sys.argv[1], sys.argv[2] == "1", int(sys.argv[3])
view = cavitas.View(cavitas.Trajectory.read(path) if trajectory else path)
view.serve(port=port)
print("cavitas-url", view.url, flush=True)
view.wait()
`;

const servers = new Set<ChildProcess>();

interface PythonApi {
	environments: {
		getActiveEnvironmentPath(resource?: vscode.Uri): { path: string };
		resolveEnvironment(environment: { path: string }): Promise<{ executable: { uri?: vscode.Uri } } | undefined>;
	};
}

async function interpreter(file: vscode.Uri): Promise<string> {
	const extension = vscode.extensions.getExtension<PythonApi>('ms-python.python');
	if (!extension) {
		throw new Error('cavitas needs the Python extension (ms-python.python) to find your interpreter. Install it, then reopen this file.');
	}
	const api = await extension.activate();
	const environment = await api.environments.resolveEnvironment(api.environments.getActiveEnvironmentPath(file));
	const executable = environment?.executable.uri?.fsPath;
	if (!executable) {
		throw new Error('No Python interpreter is selected. Run "Python: Select Interpreter", then reopen this file.');
	}
	return executable;
}

function serve(python: string, file: string, panel: vscode.WebviewPanel): Promise<string> {
	const trajectory = /\.extxyz$|^XDATCAR/.test(path.basename(file)) ? '1' : '0';
	const port = String(vscode.workspace.getConfiguration('cavitas').get<number>('port', 0));
	const child = spawn(python, ['-c', SERVE, file, trajectory, port], { cwd: path.dirname(file) });
	servers.add(child);
	child.on('exit', () => servers.delete(child));
	panel.onDidDispose(() => child.kill());
	let output = '';
	let errors = '';
	child.stderr.on('data', chunk => (errors += chunk));
	return new Promise((resolve, reject) => {
		child.stdout.on('data', chunk => {
			output += chunk;
			const served = /^cavitas-url (\S+)$/m.exec(output);
			if (served) {
				resolve(served[1]);
			}
		});
		child.on('error', error => reject(new Error(`${python} could not be started: ${error.message}`)));
		child.on('exit', () => {
			if (errors.includes("No module named 'cavitas'")) {
				reject(new Error(`cavitas is not installed in ${python}. Install it into that interpreter, or pick one that has it with "Python: Select Interpreter".`));
			}
			reject(new Error(`${python} stopped before the View was served:\n${errors.trim()}`));
		});
	});
}

function message(text: string): string {
	const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
	return `<!DOCTYPE html><html><body><pre style="white-space:pre-wrap">${escaped}</pre></body></html>`;
}

function frame(address: vscode.Uri): string {
	return `<!DOCTYPE html><html><body style="margin:0;padding:0;overflow:hidden">
<iframe src="${address.toString(true)}" style="border:0;width:100%;height:100vh"></iframe></body></html>`;
}

class ViewProvider implements vscode.CustomReadonlyEditorProvider {
	readonly served = new Map<string, string>();

	openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
		return { uri, dispose: () => undefined };
	}

	async resolveCustomEditor(document: vscode.CustomDocument, panel: vscode.WebviewPanel): Promise<void> {
		const file = document.uri.fsPath;
		panel.webview.options = { enableScripts: true };
		panel.webview.html = message(`Opening ${path.basename(file)} in cavitas`);
		try {
			const url = await serve(await interpreter(document.uri), file, panel);
			this.served.set(file, url);
			panel.webview.html = frame(await vscode.env.asExternalUri(vscode.Uri.parse(url)));
		} catch (error) {
			panel.webview.html = message((error as Error).message);
		}
	}
}

export function activate(context: vscode.ExtensionContext) {
	const provider = new ViewProvider();
	context.subscriptions.push(
		vscode.window.registerCustomEditorProvider('cavitas.view', provider, {
			webviewOptions: { retainContextWhenHidden: true }
		})
	);
	return { served: provider.served };
}

export function deactivate() {
	servers.forEach(server => server.kill());
}

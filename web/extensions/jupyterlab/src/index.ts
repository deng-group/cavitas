import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import {
  ABCWidgetFactory,
  DocumentRegistry,
  DocumentWidget,
  TextModelFactory
} from '@jupyterlab/docregistry';
import { NotebookActions, NotebookPanel } from '@jupyterlab/notebook';
import { Widget } from '@lumino/widgets';

const TRAJECTORY_TYPES = ['cavitas-extxyz', 'cavitas-xdatcar'];
const FILE_TYPES = [
  { name: 'cavitas-cif', displayName: 'CIF', extensions: ['.cif'] },
  { name: 'cavitas-poscar', displayName: 'POSCAR', pattern: '^POSCAR' },
  {
    name: 'cavitas-extxyz',
    displayName: 'Extended XYZ',
    extensions: ['.extxyz']
  },
  { name: 'cavitas-xdatcar', displayName: 'XDATCAR', pattern: '^XDATCAR' }
];

class UnreadModelFactory extends TextModelFactory {
  get name(): string {
    return 'cavitas-unread';
  }
  get fileFormat(): null {
    return null;
  }
}

function viewCode(name: string, trajectory: boolean): string {
  const source = JSON.stringify(name);
  const target = trajectory ? `cavitas.Trajectory.read(${source})` : source;
  return `import cavitas\n\ncavitas.View(${target})`;
}

function notebookFor(code: string): object {
  return {
    cells: [{ cell_type: 'code', metadata: {}, outputs: [], source: code }],
    metadata: {
      kernelspec: { name: 'python3', display_name: 'Python 3' }
    },
    nbformat: 4,
    nbformat_minor: 5
  };
}

async function openInNotebook(
  app: JupyterFrontEnd,
  path: string,
  trajectory: boolean
): Promise<void> {
  const name = path.split('/').pop() as string;
  const notebookPath = `${path}.cavitas.ipynb`;
  const contents = app.serviceManager.contents;
  const existing = await contents
    .get(notebookPath, { content: false })
    .catch(() => null);
  if (existing === null) {
    await contents.save(notebookPath, {
      type: 'notebook',
      format: 'json',
      content: notebookFor(viewCode(name, trajectory))
    });
  }
  const panel = (await app.commands.execute('docmanager:open', {
    path: notebookPath,
    factory: 'Notebook'
  })) as NotebookPanel;
  await panel.context.ready;
  await panel.sessionContext.ready;
  await NotebookActions.runAll(panel.content, panel.sessionContext);
}

class OpenerFactory extends ABCWidgetFactory<DocumentWidget> {
  constructor(private app: JupyterFrontEnd) {
    super({
      name: 'cavitas',
      label: 'cavitas View',
      modelName: 'cavitas-unread',
      fileTypes: FILE_TYPES.map(type => type.name),
      defaultFor: FILE_TYPES.map(type => type.name)
    });
  }

  protected createNewWidget(context: DocumentRegistry.Context): DocumentWidget {
    const content = new Widget();
    content.node.textContent = `Opening ${context.path} in a cavitas notebook`;
    const widget = new DocumentWidget({ content, context });
    const type = this.app.docRegistry.getFileTypesForPath(context.path)[0];
    const trajectory = TRAJECTORY_TYPES.includes(type?.name ?? '');
    openInNotebook(this.app, context.path, trajectory)
      .then(() => widget.dispose())
      .catch(error => {
        content.node.textContent = `cavitas could not open ${context.path}: ${error}`;
      });
    return widget;
  }
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: 'cavitas-jupyterlab:plugin',
  description:
    'Open structure and trajectory files in a cavitas View by double-click',
  autoStart: true,
  activate: (app: JupyterFrontEnd) => {
    FILE_TYPES.forEach(type =>
      app.docRegistry.addFileType({ ...type, contentType: 'file' })
    );
    app.docRegistry.addModelFactory(new UnreadModelFactory());
    app.docRegistry.addWidgetFactory(new OpenerFactory(app));
  }
};

export default plugin;

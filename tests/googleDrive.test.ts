import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleDrive } from '../src/googleDrive';

vi.mock('../src/config', () => ({
  driveScope: 'https://www.googleapis.com/auth/drive.file',
  googleConfig: {},
  hasGoogleConfig: () => false,
  pdfMimeType: 'application/pdf',
  folderMimeType: 'application/vnd.google-apps.folder',
}));

function authorizedDrive(): GoogleDrive {
  const drive = new GoogleDrive();
  // Isolate the HTTP contract from the externally hosted OAuth UI.
  Object.assign(drive, { token: { accessToken: 'test-token', expiresAt: Date.now() + 60000 } });
  return drive;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('Drive uploads', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('uploads a PDF with its pre-generated ID and chosen parent folder', async () => {
    fetchMock
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(
        new Response('', { headers: { Location: 'https://www.googleapis.com/upload/session' } }),
      )
      .mockResolvedValueOnce(json({ id: 'stable-id' }));
    const blob = new Blob(['pdf-bytes'], { type: 'application/pdf' });
    await authorizedDrive().uploadPdf('stable-id', 'exam.pdf', 'chosen-folder', blob);
    const sessionRequest = fetchMock.mock.calls[1][1]!;
    expect(JSON.parse(sessionRequest.body as string)).toEqual({
      id: 'stable-id',
      name: 'exam.pdf',
      mimeType: 'application/pdf',
      parents: ['chosen-folder'],
    });
    expect(new Headers(sessionRequest.headers).get('Authorization')).toBe('Bearer test-token');
    expect(fetchMock.mock.calls[2][1]?.body).toBe(blob);
    expect(fetchMock.mock.calls[2][1]?.method).toBe('PUT');
  });

  it('does not create a duplicate when retrying after a lost upload response', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 'already-created' }));
    await authorizedDrive().uploadPdf('already-created', 'exam.pdf', 'folder', new Blob());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/files/already-created?');
  });

  it('preserves a failed upload as retryable', async () => {
    fetchMock
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(
        new Response('', { headers: { Location: 'https://www.googleapis.com/upload/session' } }),
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(
      authorizedDrive().uploadPdf('stable-id', 'exam.pdf', 'folder', new Blob()),
    ).rejects.toThrow('Check your connection and retry');
  });

  it('invalidates rejected tokens and asks for reconnection', async () => {
    fetchMock.mockResolvedValueOnce(json({}, 401));
    const drive = authorizedDrive();
    await expect(drive.generateFileId()).rejects.toThrow('session expired');
    expect(drive.connected).toBe(false);
  });

  it('rejects read-only folders before uploading', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        mimeType: 'application/vnd.google-apps.folder',
        capabilities: { canAddChildren: false },
      }),
    );
    await expect(
      authorizedDrive().verifyFolder({
        id: 'folder',
        name: 'Read only',
        mimeType: 'application/vnd.google-apps.folder',
      }),
    ).rejects.toThrow('writable output folder');
  });

  it('reports permission and quota errors from Drive', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'Storage quota exceeded' } }, 403));
    await expect(authorizedDrive().generateFileId()).rejects.toThrow(
      'Google Drive (403): Storage quota exceeded',
    );
  });
});

describe('Drive download progress', () => {
  const item = { id: 'source', name: 'exam.pdf', mimeType: 'application/pdf' };
  beforeEach(() => {
    vi.spyOn(performance, 'now').mockImplementation(
      (() => {
        let now = 0;
        return () => (now += 150);
      })(),
    );
  });

  it.each([true, false])('streams exact bytes with known size: %s', async (known) => {
    let index = 0;
    const chunks = [new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])];
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index < chunks.length) {
          controller.enqueue(chunks[index++]);
        } else {
          controller.close();
        }
      },
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(known ? { size: '5' } : {}))
        .mockResolvedValueOnce(new Response(stream)),
    );
    const progress = vi.fn();
    const bytes = await authorizedDrive().downloadPdf(item, new AbortController().signal, progress);
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4, 5]);
    expect(progress).toHaveBeenCalledWith(2, known ? 5 : undefined);
    expect(progress).toHaveBeenLastCalledWith(5, 5);
  });

  it('cancels a pending streamed download without returning partial PDF bytes', async () => {
    const cancel = vi.fn();
    const controller = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array([1]));
      },
      cancel,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(json({})).mockResolvedValueOnce(new Response(stream)),
    );
    const download = authorizedDrive().downloadPdf(item, controller.signal, (received) => {
      if (received) {
        controller.abort();
      }
    });
    await expect(download).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('reports interrupted downloads as retryable failures', async () => {
    let reads = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (!reads++) {
          c.enqueue(new Uint8Array([1]));
        } else {
          c.error(new Error('Connection lost'));
        }
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(json({})).mockResolvedValueOnce(new Response(stream)),
    );
    await expect(authorizedDrive().downloadPdf(item, new AbortController().signal)).rejects.toThrow(
      'File download failed. Check your connection and retry.',
    );
  });
});

describe('matching Drive operations', () => {
  it('loads all pages of a folder listing', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ files: [{ id: 'a' }], nextPageToken: 'next' }))
      .mockResolvedValueOnce(json({ files: [{ id: 'b' }] }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await authorizedDrive().listFolderPdfs("folder'quoted")).toEqual([
      { id: 'a' },
      { id: 'b' },
    ]);
    const first = new URL(fetchMock.mock.calls[0][0]);
    expect(first.searchParams.get('q')).toContain("'folder\\'quoted' in parents");
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('pageToken')).toBe('next');
  });
  it('rejects incomplete listings rather than silently skipping exams', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ files: [], incompleteSearch: true })));
    await expect(authorizedDrive().listFolderPdfs('folder')).rejects.toThrow('incomplete');
  });
  it('does not rename when another file already has the target name', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json({
        files: [
          { id: 'a', name: 'exam.pdf' },
          { id: 'b', name: 'Müller_Anna.pdf' },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      authorizedDrive().renameExam(
        { id: 'a', name: 'exam.pdf', mimeType: 'application/pdf' },
        'folder',
        'Müller_Anna.pdf',
      ),
    ).rejects.toThrow('already named');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('scan copies', () => {
  const scan = { id: 'scan', name: 'original.pdf', mimeType: 'application/pdf' };
  it('copies into the destination with a new stable ID and name without modifying the source', async () => {
    const result = { id: 'copy-id', name: 'renamed.pdf', mimeType: scan.mimeType };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json({ mimeType: scan.mimeType, parents: ['input'] }))
      .mockResolvedValueOnce(json({ files: [] }))
      .mockResolvedValueOnce(json(result));
    vi.stubGlobal('fetch', fetchMock);
    expect(
      await authorizedDrive().copyScan(scan, 'input', 'scans', 'renamed.pdf', 'copy-id'),
    ).toEqual(result);
    const [url, request] = fetchMock.mock.calls[3];
    expect(new URL(url).pathname).toBe('/drive/v3/files/scan/copy');
    expect(request.method).toBe('POST');
    expect(JSON.parse(request.body)).toEqual({
      id: 'copy-id',
      name: 'renamed.pdf',
      parents: ['scans'],
    });
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === 'POST')).toBe(
      true,
    );
  });
  it('recognizes a completed copy after a lost response', async () => {
    const copied = {
      id: 'copy-id',
      name: 'renamed.pdf',
      mimeType: scan.mimeType,
      parents: ['scans'],
    };
    const fetchMock = vi.fn().mockResolvedValue(json(copied));
    vi.stubGlobal('fetch', fetchMock);
    expect(
      await authorizedDrive().copyScan(scan, 'input', 'scans', 'renamed.pdf', 'copy-id'),
    ).toEqual(copied);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('rejects a scan moved elsewhere', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json({ mimeType: scan.mimeType, parents: ['other'] }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      authorizedDrive().copyScan(scan, 'input', 'scans', 'renamed.pdf', 'copy-id'),
    ).rejects.toThrow('no longer');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('rejects a duplicate destination filename', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json({ mimeType: scan.mimeType, parents: ['input'] }))
      .mockResolvedValueOnce(json({ files: [{ id: 'other', name: 'renamed.pdf' }] }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      authorizedDrive().copyScan(scan, 'input', 'scans', 'renamed.pdf', 'copy-id'),
    ).rejects.toThrow('already exists');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it('does not silently accept a changed copy on retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        json({
          id: 'copy-id',
          name: 'renamed.pdf',
          mimeType: scan.mimeType,
          parents: ['elsewhere'],
        }),
      ),
    );
    await expect(
      authorizedDrive().copyScan(scan, 'input', 'scans', 'renamed.pdf', 'copy-id'),
    ).rejects.toThrow('changed or moved');
  });
});

describe('preview destination parent folder', () => {
  const folder = { id: 'split', name: '03_Split', mimeType: 'application/vnd.google-apps.folder' };
  it('reads the Test folder from the actual Drive parent, independent of folder names', async () => {
    const parent = { id: 'test', name: '01_Test', mimeType: folder.mimeType };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ mimeType: folder.mimeType, parents: ['test'] }))
      .mockResolvedValueOnce(json(parent));
    vi.stubGlobal('fetch', fetchMock);
    expect(await authorizedDrive().getParentFolder(folder)).toEqual(parent);
    expect(new URL(fetchMock.mock.calls[1][0]).pathname).toBe('/drive/v3/files/test');
  });
  it('rejects an exam folder without a parent Test folder', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ mimeType: folder.mimeType, parents: [] })),
    );
    await expect(authorizedDrive().getParentFolder(folder)).rejects.toThrow('inside a Test folder');
  });
});

describe('results JSON uploads', () => {
  it('creates UTF-8 JSON in the course folder using a stable ID', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(
        json({ id: 'results-id', name: 'results.json', mimeType: 'application/json' }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const content = '{\n  "Müller Anna": {"points":"17,5","mark":"2+"}\n}\n';
    await authorizedDrive().saveJsonFile('results-id', 'results.json', 'course', content);
    const request = fetchMock.mock.calls[1][1];
    expect(request.method).toBe('POST');
    expect(String(fetchMock.mock.calls[1][0])).toContain('uploadType=multipart');
    const body = await (request.body as Blob).text();
    expect(body).toContain(
      JSON.stringify({
        id: 'results-id',
        name: 'results.json',
        mimeType: 'application/json',
        parents: ['course'],
      }),
    );
    expect(body).toContain(content);
    expect(new Headers(request.headers).get('Content-Type')).toMatch(
      /^multipart\/related; boundary=edu-results-/,
    );
  });
  it('updates existing content without creating a second file', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          id: 'existing',
          name: 'results.json',
          mimeType: 'application/json',
          parents: ['course'],
        }),
      )
      .mockResolvedValueOnce(json({ id: 'existing' }));
    vi.stubGlobal('fetch', fetchMock);
    await authorizedDrive().saveJsonFile('existing', 'results.json', 'course', '{\n}\n');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'PATCH', body: '{\n}\n' });
    expect(String(fetchMock.mock.calls[1][0])).toContain('/files/existing?uploadType=media');
  });
  it('refuses to overwrite a file moved to another folder', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      json({
        id: 'existing',
        name: 'results.json',
        mimeType: 'application/json',
        parents: ['elsewhere'],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      authorizedDrive().saveJsonFile('existing', 'results.json', 'course', '{}'),
    ).rejects.toThrow('moved, renamed, or deleted');
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('Documentation spreadsheet', () => {
  it('updates metadata and replaces all old student values in a single batch', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({
          sheets: [
            { properties: { title: 'Import', sheetId: 7, gridProperties: { rowCount: 100 } } },
          ],
        }),
      )
      .mockResolvedValueOnce(json({}));
    vi.stubGlobal('fetch', fetchMock);
    await authorizedDrive().writeDocumentationSheet(
      'sheet-id',
      ['Physik', '6', 'PH6d', '2026-10-03', '1'],
      [['Müller, Anna', '2+', '17,5']],
    );
    const body = JSON.parse(fetchMock.mock.calls[1][1]!.body as string);
    expect(body.requests).toHaveLength(2);
    expect(body.requests[0].updateCells.rows[1].values[0].userEnteredValue).toEqual({
      numberValue: 6,
    });
    expect(body.requests[0].updateCells.rows[3].values[0].userEnteredValue).toEqual({
      numberValue: 46298,
    });
    expect(body.requests[1].updateCells.range).toEqual({
      sheetId: 7,
      startRowIndex: 9,
      endRowIndex: 100,
      startColumnIndex: 0,
      endColumnIndex: 3,
    });
    expect(
      body.requests[1].updateCells.rows[0].values.map(
        (cell: { userEnteredValue: unknown }) => cell.userEnteredValue,
      ),
    ).toEqual([{ stringValue: 'Müller, Anna' }, { stringValue: '2+' }, { numberValue: 17.5 }]);
  });

  it('does not write when the Import tab is missing', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ sheets: [] }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(authorizedDrive().writeDocumentationSheet('sheet-id', [], [])).rejects.toThrow(
      'no Import sheet',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('sample submission', () => {
  it.each(['Klausuren / 01_Licht', 'LZKs / 01_Licht', '01_Licht'])(
    'reuses sample copies and adds an overview row for %s',
    async (testName) => {
      const drive = authorizedDrive();
      const folder = 'application/vnd.google-apps.folder';
      const spreadsheet = 'application/vnd.google-apps.spreadsheet';
      const root = { id: 'root', name: 'Root', mimeType: folder };
      const exam = { id: 'exam', name: 'exam.pdf', mimeType: 'application/pdf' };
      const list = vi.spyOn(drive, 'listFolderItems');
      list.mockResolvedValueOnce([{ id: 'results', name: 'Ergebnisbogen', mimeType: spreadsheet }]);
      list.mockResolvedValueOnce([
        { id: 'sheet', name: 'Klausureinreichungen_Übersicht_2026', mimeType: spreadsheet },
      ]);
      list.mockResolvedValueOnce([{ id: 'course', name: 'PH6d', mimeType: folder }]);
      list.mockResolvedValueOnce([{ id: 'test', name: '01_Licht', mimeType: folder }]);
      list.mockResolvedValueOnce([
        { ...exam, id: 'copy', appProperties: { sampleSource: 'exam' } },
        {
          id: 'results-copy',
          name: 'Ergebnisbogen',
          mimeType: spreadsheet,
          appProperties: { sampleSource: 'results' },
        },
      ]);
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          json({ sheets: [{ properties: { title: 'Overview', sheetId: 7 } }] }),
        )
        .mockResolvedValueOnce(
          json({
            values: [
              ['Index', 'Course', 'Link'],
              [3, 'PH5', 'old'],
            ],
          }),
        )
        .mockResolvedValueOnce(json({}));
      vi.stubGlobal('fetch', fetchMock);
      expect(
        await drive.submitSamples(root, 'PH6d', testName, 'source-test', [exam]),
      ).toMatchObject({
        id: 'test',
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const request = JSON.parse(fetchMock.mock.calls[2][1]!.body as string).requests[0]
        .appendCells;
      expect(request.sheetId).toBe(7);
      expect(request.fields).toBe(
        'userEnteredValue,userEnteredFormat.textFormat.bold,userEnteredFormat.backgroundColorStyle',
      );
      expect(request.rows[0].values).toEqual(
        [
          { userEnteredValue: { numberValue: 4 } },
          { userEnteredValue: { stringValue: 'PH6d' } },
          { userEnteredValue: { stringValue: 'https://drive.google.com/drive/folders/test' } },
        ].map((cell) => ({
          ...cell,
          userEnteredFormat: {
            textFormat: { bold: false },
            backgroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } },
          },
        })),
      );
    },
  );
  it('copies the Ergebnisbogen next to the selected exams', async () => {
    const drive = authorizedDrive();
    const folder = 'application/vnd.google-apps.folder';
    const spreadsheet = 'application/vnd.google-apps.spreadsheet';
    const root = { id: 'root', name: 'Root', mimeType: folder };
    const exam = { id: 'exam', name: 'exam.pdf', mimeType: 'application/pdf' };
    const list = vi.spyOn(drive, 'listFolderItems');
    list.mockResolvedValueOnce([{ id: 'results', name: 'Ergebnisbogen', mimeType: spreadsheet }]);
    list.mockResolvedValueOnce([
      { id: 'overview', name: 'Klausureinreichungen_Übersicht', mimeType: spreadsheet },
    ]);
    list.mockResolvedValueOnce([{ id: 'course', name: 'PH6d', mimeType: folder }]);
    list.mockResolvedValueOnce([{ id: 'test', name: '01_Licht', mimeType: folder }]);
    list.mockResolvedValueOnce([]);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ sheets: [{ properties: { title: 'Overview', sheetId: 7 } }] }))
      .mockResolvedValueOnce(json({ values: [] }))
      .mockResolvedValueOnce(json({}));
    vi.stubGlobal('fetch', fetchMock);
    await drive.submitSamples(root, 'PH6d', '01_Licht', 'source-test', [exam]);
    expect(fetchMock.mock.calls[1][0]).toContain('/files/results/copy');
    expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({
      name: 'Ergebnisbogen',
      parents: ['test'],
      appProperties: { sampleSource: 'results' },
    });
  });

  it.each([[[]], [[1, 2]]])(
    'requires exactly one Ergebnisbogen before modifying Drive',
    async (matches) => {
      const drive = authorizedDrive();
      const spreadsheet = 'application/vnd.google-apps.spreadsheet';
      vi.spyOn(drive, 'listFolderItems').mockResolvedValue(
        matches.map((id) => ({ id: String(id), name: 'Ergebnisbogen', mimeType: spreadsheet })),
      );
      await expect(
        drive.submitSamples(
          { id: 'root', name: 'Root', mimeType: 'application/vnd.google-apps.folder' },
          'PH6d',
          '01_Licht',
          'source-test',
          [],
        ),
      ).rejects.toThrow('exactly one Ergebnisbogen');
    },
  );
});

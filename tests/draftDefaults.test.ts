import { afterEach, expect, it, vi } from 'vitest';
import { DraftTask } from '../src/drafts';
import type { GoogleDrive } from '../src/googleDrive';

it('uses the selected course and test category and retains manual edits on refresh', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal('document', { getElementById: () => null });
  const task = new DraftTask(
    {} as GoogleDrive,
    () => {},
    () => {},
  );
  const course = { id: 'course', name: 'ph6c', mimeType: 'folder' };
  const lzk = { id: 'lzk', name: 'LZKs / 01_Test', mimeType: 'folder' };
  const klausur = { id: 'klausur', name: 'Klausuren / 01_Test', mimeType: 'folder' };
  task.setPaths({}, undefined, course, lzk);
  expect(task.render(true)).toContain('value="bulk-send, ph6c"');
  expect(task.render(true)).toContain('value="LZK" selected');
  task.input('draft-subject', 'Eigene LZK');
  task.input('draft-labels', 'custom');
  task.setPaths({}, undefined, course, lzk);
  expect(task.render(true)).toContain('value="custom"');
  task.setPaths({}, undefined, course, klausur);
  expect(task.render(true)).toContain('value="Klausur" selected');
  expect(task.render(true)).toContain('value="bulk-send, ph6c"');
  task.setPaths({}, undefined, course, lzk);
  expect(task.render(true)).toContain('value="Eigene LZK"');
});

afterEach(() => vi.unstubAllGlobals());

it('derives labels and default subjects from the course subject without overwriting edits', () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('document', { getElementById: () => null });
  const task = new DraftTask(
    {} as GoogleDrive,
    () => {},
    () => {},
  );
  const course = { id: 'course', name: '11abc', mimeType: 'folder' };
  const test = { id: 'test', name: 'Klausuren / 01_Test', mimeType: 'folder' };
  task.setPaths({}, undefined, course, test);
  task.setDerivedSubject('course', 'Informatik');
  expect(task.render(true)).toContain('value="bulk-send, if11abc"');
  expect(task.render(true)).toContain('value="Klausur Informatik"');
  task.changeTemplateType('LZK');
  expect(task.render(true)).toContain('value="LZK Informatik"');
  task.input('draft-labels', 'custom');
  task.input('draft-subject', 'Custom');
  task.setDerivedSubject('course', 'Physik');
  expect(task.render(true)).toContain('value="custom"');
  expect(task.render(true)).toContain('value="Custom"');
});

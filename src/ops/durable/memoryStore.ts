// In-memory stand-in for the cloud store. Used by the tests (and nothing else).
import type { DurableStore, DurableDoc, BackupFileInfo } from './types';

export class MemoryDurableStore implements DurableStore {
  readonly name = 'memory';
  docs = new Map<string, DurableDoc>();
  files = new Map<string, Buffer>();
  backups = new Map<string, { data: Buffer; updatedAt: string }>();
  failNext = 0; // tests: make the next N calls fail like a network outage
  private maybeFail() { if (this.failNext > 0) { this.failNext--; throw new Error('simulated outage'); } }
  async putDocs(docs: DurableDoc[]) { this.maybeFail(); for (const d of docs) this.docs.set(`${d.collection}/${d.id}`, { ...d }); }
  async deleteDocs(collection: DurableDoc['collection'], ids: string[]) { this.maybeFail(); for (const id of ids) this.docs.delete(`${collection}/${id}`); }
  async getDocs(collection: DurableDoc['collection']) { this.maybeFail(); return [...this.docs.values()].filter((d) => d.collection === collection); }
  async getDoc(collection: DurableDoc['collection'], id: string) { this.maybeFail(); return this.docs.get(`${collection}/${id}`) || null; }
  async countDocs(collection: DurableDoc['collection']) { this.maybeFail(); return [...this.docs.values()].filter((d) => d.collection === collection && !/~part\d+$/.test(d.id)).length; }
  async putFile(name: string, data: Buffer) { this.maybeFail(); this.files.set(name, data); }
  async getFile(name: string) { this.maybeFail(); return this.files.get(name) || null; }
  async listFiles() { this.maybeFail(); return [...this.files.keys()]; }
  async deleteFile(name: string) { this.maybeFail(); this.files.delete(name); }
  async putBackup(name: string, data: Buffer) { this.maybeFail(); this.backups.set(name, { data, updatedAt: new Date().toISOString() }); }
  async getBackup(name: string) { this.maybeFail(); return this.backups.get(name)?.data || null; }
  async listBackups(): Promise<BackupFileInfo[]> { this.maybeFail(); return [...this.backups.entries()].map(([name, v]) => ({ name, size: v.data.length, updatedAt: v.updatedAt })); }
  async deleteBackup(name: string) { this.backups.delete(name); }
}

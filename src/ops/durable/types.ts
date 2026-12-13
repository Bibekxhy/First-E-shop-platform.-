// A durable place to keep a second copy of the shop (Firestore + Cloud Storage in production, memory in tests).
// Customers and orders are additive; the live catalog (groups) mirrors deletions so removed products never return.
export interface DurableDoc {
  collection: 'customers' | 'orders' | 'groups' | 'meta' | 'trash';
  id: string;
  json: string;      // the record as JSON text
  hash: string;      // sha1 of json, to tell what changed
  updatedAt: string;
}

export interface BackupFileInfo { name: string; size: number; updatedAt: string }

export interface DurableStore {
  readonly name: string;
  putDocs(docs: DurableDoc[]): Promise<void>;
  deleteDocs?(collection: DurableDoc['collection'], ids: string[]): Promise<void>;
  getDocs(collection: DurableDoc['collection']): Promise<DurableDoc[]>;
  /** one document, or null. Cheap: used for the small "versions" record */
  getDoc(collection: DurableDoc['collection'], id: string): Promise<DurableDoc | null>;
  /** how many documents (Firestore counts server side: about 1 read per 1000 documents, instead of one per document) */
  countDocs(collection: DurableDoc['collection']): Promise<number>;
  putFile(name: string, data: Buffer): Promise<void>;
  getFile(name: string): Promise<Buffer | null>;
  listFiles(): Promise<string[]>;
  deleteFile?(name: string): Promise<void>;
  putBackup(name: string, data: Buffer): Promise<void>;
  getBackup(name: string): Promise<Buffer | null>;
  listBackups(): Promise<BackupFileInfo[]>;
  /** only ever used by the backup retention rule, on backup files that this system created */
  deleteBackup(name: string): Promise<void>;
}

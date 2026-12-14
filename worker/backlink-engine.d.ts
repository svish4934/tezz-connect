export interface BacklinkEngineDatabase {
 prepare(query:string): { bind(...values:unknown[]): { run():Promise<unknown>; all<T=Record<string,unknown>>():Promise<{results:T[]}> }; all<T=Record<string,unknown>>():Promise<{results:T[]}> };
}
export interface BacklinkEngineEnv {
 BENCHMARKS_DB:BacklinkEngineDatabase; BACKLINK_ENGINE_ENABLED?:string;

 BACKLINK_COMPETITORS?:string;
}
export function monthlyDomainTarget(activatedAt:string|Date,now?:Date):number;
export function runBacklinkEngineDaily(env:BacklinkEngineEnv):Promise<{enabled:boolean;reason:string;discovered:number;approved:number;dispatched:number;verified:number}>;
export function getBacklinkEngineStatus(db:BacklinkEngineDatabase,activatedAt:string):Promise<Record<string,unknown>>;

export function registrableRootDomain(hostname:string):string;
export function importCompetitorBacklinkCsv(db:BacklinkEngineDatabase,csv:string,competitors?:string[]):Promise<{imported:number;duplicates:number;skipped:number;queued:number;source:string;rowsProcessed:number}>;
export const importBingBacklinkCsv: typeof importCompetitorBacklinkCsv;

export function pageHasNoindexDirective(html:string,xRobotsTag?:string):boolean;

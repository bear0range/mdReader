export type Entry = {name:string;path:string;type:'file'|'folder';children?:Entry[]};
export type Workspace = {root:string;name:string;tree:Entry[];recentRoots:string[]};
export type Draft = {content:string;baseRevision:string;updatedAt?:number|string};
export type FileData = {path:string;content:string;revision:string;draft?:Draft|null};
export type OpenDocument = FileData & {saved:string;status:'saved'|'dirty'|'saving'|'error'|'conflict';message?:string};

export class ApiError extends Error {
  constructor(message:string,readonly status:number) { super(message); }
}

export function urlFor(route:string,root?:string,path?:string){
  const url=new URL('/api/'+route,location.origin);
  if(root) url.searchParams.set('root',root);
  if(path!==undefined) url.searchParams.set('path',path);
  return url.pathname+url.search;
}
export async function request<T>(route:string, options:{method?:string;root?:string;path?:string;body?:unknown}={}):Promise<T>{
  const response=await fetch(urlFor(route,options.root,options.path),{
    method:options.method??'GET',
    headers:options.body!==undefined?{'Content-Type':'application/json'}:undefined,
    body:options.body!==undefined?JSON.stringify(options.body):undefined
  });
  if(!response.ok){
    const result=await response.json().catch(()=>({}));
    throw new ApiError(result.error??('请求失败 ('+response.status+')'),response.status);
  }
  return response.json();
}
export const fileName=(path:string)=>path.split('/').pop()??path;
export const directory=(path:string)=>path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';
export const joinPath=(parent:string,name:string)=>parent?parent+'/'+name:name;
export function flatFiles(entries:Entry[]):Entry[]{
  return entries.flatMap(entry=>entry.type==='file'?[entry]:flatFiles(entry.children??[]));
}
export function readStored<T>(key:string,fallback:T):T{
  try { return JSON.parse(localStorage.getItem('moye.v1.'+key)??'null')??fallback; }catch{ return fallback; }
}
export function storeValue(key:string,value:unknown){
  const storageKey='moye.v1.'+key, encoded=JSON.stringify(value);
  try{if(value===null)localStorage.removeItem(storageKey);else localStorage.setItem(storageKey,encoded);}catch{/* The document service also keeps recovery drafts on disk. */}
  if(!key.startsWith('draft:')){
    void request('preferences',{method:'PUT',body:{key:storageKey,value:encoded}}).catch(error=>{
      window.dispatchEvent(new CustomEvent('moye-preference-error',{detail:error.message}));
    });
  }
}
export function extractHeadings(content:string) {
  let fence='', previous='';
  const result:{level:number;text:string}[]=[];
  for(const line of content.split(/\r?\n/)){
    const marker=line.match(/^ {0,3}(`{3,}|~{3,})/);
    if(marker){if(!fence)fence=marker[1];else if(marker[1][0]===fence[0]&&marker[1].length>=fence.length)fence=''; previous='';continue}
    if(fence) continue;
    const heading=line.match(/^ {0,3}(#{1,6})(?:\s+|$)(.*)$/);
    if(heading) result.push({level:heading[1].length,text:heading[2].replace(/\s+#+\s*$/,'').trim()});
    else if(previous.trim() && /^ {0,3}(=+|-+)\s*$/.test(line)) result.push({level:line.trim()[0]==='='?1:2,text:previous.trim()});
    previous=heading?'':line;
  }
  return result;
}

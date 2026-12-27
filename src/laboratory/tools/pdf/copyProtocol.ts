import type {PageRef} from './model'

export type SourceFile={id:string;file:File}
export type CopyJob=
 | {kind:'inspect';file:File;remaining:number}
 | {kind:'copy';sources:SourceFile[];pages:PageRef[];maxBytes:number}
export type CopyReply={ok:true;count:number}|{ok:true;bytes:ArrayBuffer}|{ok:false;message:string}

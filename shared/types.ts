export type Side = "me" | "parent"
export type Both<T> = Record<Side, T>
export type Word = {id:number, text:string, start:number|null, end:number|null, usable?:false}
export type Span = {ids:[number,number], start:number, end:number, text:string}
export type Cut = {lastShared:Word,firstAfter:Word,stopSeconds:number,resumeSeconds:number}
export type TimedTake = {language:string,duration:number,words:Word[]}
export type Cue = {start:number,end:number,en:string}
export type PairResult = {
  version:1
  takes:Both<TimedTake>
  proposal:{status:"proposed",split:Both<Cut|null>,links:Both<Span>[],warnings:string[]}
  captions:Both<Cue[]>
}
export type Accepted = {id:string}
export type Job =
 | {state:"queued"|"transcribing"|"aligning"|"translating"}
 | {state:"ready",result:PairResult}
 | {state:"failed",code:string,message:string,retryable:boolean}

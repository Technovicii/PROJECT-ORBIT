/** A local-only SVG fragment ID. Encode arbitrary imported IDs, never use
 * imported strings as URLs. Reusing the artwork avoids duplicating long paths. */
export function strokeArtId(node:{boardId:string;id:string}){
  const key=(s:string)=>Array.from(s,c=>c.codePointAt(0)!.toString(36)).join('_')
  return 'orbit-ink-'+key(node.boardId)+'-'+key(node.id)
}

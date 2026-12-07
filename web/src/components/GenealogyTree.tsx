import { Link } from 'react-router-dom';
import { useFetch, LotCode, Loading, Badge, cx } from './ui';
import { n, monthYear, ORIGIN_LABEL } from '../lib/format';

function Node({ node, last, depth }: { node: any; last: boolean; depth: number }) {
  return (
    <li className="relative">
      {depth > 0 && (
        <>
          <span className="absolute -left-5 top-0 h-5 w-5 rounded-bl-md border-b border-l border-line-strong" />
          {!last && <span className="absolute -left-5 top-5 bottom-0 border-l border-line-strong" />}
        </>
      )}
      <Link
        to={`/lotti/${node.id}?tab=albero`}
        className={cx(
          'mb-2 inline-flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-[13px] transition-colors',
          node.focus ? 'border-leaf bg-leaf-soft ring-2 ring-leaf/30' : node.in_line ? 'border-line-strong bg-white' : 'border-line bg-white/70 hover:bg-white',
          node.ref && 'border-dashed opacity-70',
        )}
      >
        <LotCode code={node.code} />
        <span className="font-mono text-[12px] text-ink-2">{node.article_code}</span>
        <span className="text-ink-3">
          {ORIGIN_LABEL[node.origin].toLowerCase()} {monthYear(node.birth_date)}, {n(node.initial_qty)} pz
          {node.qty_from_parent != null && ` · preso ${n(node.qty_from_parent)}`}
        </span>
        <span className="num text-ink-2">giacenza {n(node.stock)}</span>
        {node.sold > 0 && <span className="num text-sky">venduti {n(node.sold)}</span>}
        {node.scrapped > 0 && <span className="num text-clay">scarti {n(node.scrapped)}</span>}
        {node.status !== 'aperto' && <Badge tone={node.status}>{node.status}</Badge>}
        {node.origin === 'acquisto' && node.supplier && <span className="text-ink-3">· {node.supplier}</span>}
        {node.ref && <span className="text-ink-3">(già mostrato sopra)</span>}
      </Link>
      {node.other_parents?.length > 0 && (
        <div className="mb-2 ml-4 text-[12px] text-ink-3">
          ↑ altr{node.other_parents.length > 1 ? 'i padri' : 'o padre'}:{' '}
          {node.other_parents.map((p: any) => (
            <Link key={p.id} to={`/lotti/${p.id}?tab=albero`} className="mr-2 hover:underline">
              <LotCode code={p.code} size="sm" /> ({n(p.qty)} pz)
            </Link>
          ))}
        </div>
      )}
      {node.children?.length > 0 && (
        <ul className="ml-5 pl-5">
          {node.children.map((c: any, i: number) => (
            <Node key={c.id + '-' + i} node={c} last={i === node.children.length - 1} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function GenealogyTree({ lotId }: { lotId: number }) {
  const { data, loading } = useFetch<any>(`/lots/${lotId}/tree`);
  if (loading && !data) return <Loading />;
  return (
    <div className="overflow-x-auto">
      <p className="mb-3 text-[13px] text-ink-3">Antenati fino all'origine e tutti i discendenti, con quantità, vendite e scarti. Il lotto aperto è evidenziato.</p>
      <ul>
        {data?.roots.map((r: any, i: number) => (
          <Node key={r.id} node={r} last={i === data.roots.length - 1} depth={0} />
        ))}
      </ul>
    </div>
  );
}

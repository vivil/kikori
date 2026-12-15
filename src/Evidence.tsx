import { CodeBlock, Container, Link, Table } from "@lily-ui/react";
import { Layout, placeOf } from "./App";
import { LINKS, type Content } from "./content";
import { withOptions } from "./Pages";

/** A table of two columns whose first column names the row: an option, or a check. */
function Pairs({ id, caption, columns, rows }: { id: string; caption: string; columns: [string, string]; rows: [string, string][] }) {
  return (
    <Table role="table" caption={<span id={id}>{caption}</span>} className="tools pairs">
      <thead role="rowgroup">
        <tr role="row">
          {columns.map((column) => (
            <th key={column} scope="col" role="columnheader">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.map(([name, what]) => (
          <tr key={name} role="row">
            <th scope="row" role="rowheader">
              {/^[a-z-]/.test(name) ? <code>{name}</code> : name}
            </th>
            <td role="cell">{what}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

/** How to keep evidence of an audit: the options, what is saved, how the agent reads it, and what to take care with. */
export function Evidence({ t }: { t: Content }) {
  const e = t.evidence;
  return (
    <Layout t={t} place={placeOf(t.locale, "evidence")} current="evidence">
      <main id="main">
        <section className="band page-top" aria-labelledby="evidence-title">
          <Container width="xl">
            <h1 id="evidence-title">{e.title}</h1>
            <p className="lead">{e.lead}</p>
          </Container>
        </section>

        <section className="band band--sap band--tight" aria-labelledby="evidence-how">
          <Container width="xl" className="doc">
            <h2 id="evidence-how">{e.how.heading}</h2>
            <p>{withOptions(e.how.body)}</p>
            <CodeBlock code={e.how.code} language="sh" copyable copyLabel={t.hero.copy} copiedLabel={t.hero.copied} />
            <Pairs id="evidence-options" caption={e.how.options.caption} columns={e.how.options.columns} rows={e.how.options.rows} />
          </Container>
        </section>

        <section className="band" aria-labelledby="evidence-saved">
          <Container width="xl" className="doc">
            <h2 id="evidence-saved">{e.saved.heading}</h2>
            <p>{e.saved.lead}</p>
            <dl className="kept">
              {e.saved.items.map((item) => (
                <div key={item.term}>
                  <dt>{item.term}</dt>
                  <dd>{withOptions(item.body)}</dd>
                </div>
              ))}
            </dl>
            <Pairs id="evidence-shots" caption={e.saved.shots.caption} columns={e.saved.shots.columns} rows={e.saved.shots.rows} />
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="evidence-read">
          <Container width="xl" className="doc">
            <h2 id="evidence-read">{e.read.heading}</h2>
            {e.read.body.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </Container>
        </section>

        <section className="band" aria-labelledby="evidence-care">
          <Container width="xl" className="doc">
            <h2 id="evidence-care">{e.care.heading}</h2>
            <ul className="notes">
              {e.care.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p>
              {e.more.text} <Link href={LINKS.evidence(t.locale)}>{e.more.link}</Link>
            </p>
          </Container>
        </section>
      </main>
    </Layout>
  );
}

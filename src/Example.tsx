import { Button, CodeBlock, Container, Link, Table } from "@lily-ui/react";
import { Layout, placeOf } from "./App";
import type { Content, StatusKey } from "./content";
import example from "./data/example.json";

const STATUSES: StatusKey[] = ["fail", "review", "needs_judgment", "no_issue_found", "inapplicable", "not_checked"];
const json = (value: unknown) => JSON.stringify(value, null, 2);

/** What audit_page and collect_evidence returned for a page that W3C publishes to be tested. */
// Joins criterion names into one phrase. Japanese puts a half-width space only after an item that
// ends in an ASCII character, such as ")", so that no space falls between two Japanese words.
function listCriteria(locale: string, names: string[]): string {
  if (locale !== "ja") return new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(names);
  const [first = "", second = ""] = names;
  if (names.length === 2) return `${first}${/[\x21-\x7e]$/.test(first) ? " " : ""}と ${second}`;
  return names.join("、");
}

export function Example({ t }: { t: Content }) {
  const e = t.example;
  const data = example[t.locale];
  const place = placeOf(t.locale, "example");
  const total = STATUSES.reduce((sum, status) => sum + data.counts.before[status], 0);
  const open = data.counts.after.review + data.counts.after.needs_judgment;
  // The copy buttons of the returned data keep their own labels unless the language gives one.
  const copyLabels = t.hero.copyCode ? { copyLabel: t.hero.copyCode, copiedLabel: t.hero.copied } : {};
  return (
    <Layout t={t} place={place} current="example">
      <main id="main">
        <section className="band page-top" aria-labelledby="example-title">
          <Container width="xl">
            <h1 id="example-title">{e.title}</h1>
            <p className="lead">{e.lead}</p>
            <p className="measured">{e.measured(example.kikori, example.generated)}</p>
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="page-title">
          <Container width="xl" className="split">
            <div>
              <h2 id="page-title">{e.page.heading}</h2>
              <p>{e.page.body}</p>
              <ul className="plain">
                <li>
                  <Link href={example.urls.before}>{e.page.before}</Link>
                </li>
                <li>
                  <Link href={example.urls.after}>{e.page.after}</Link>
                </li>
              </ul>
            </div>
            <div>
              <h2>{e.ask.heading}</h2>
              <p>{e.ask.body}</p>
              <CodeBlock code={e.ask.register} language="sh" copyable copyLabel={t.hero.copy} copiedLabel={t.hero.copied} />
              {e.ask.then ? <p>{e.ask.then}</p> : null}
              <blockquote className="prompt">
                <p>{e.ask.prompt}</p>
              </blockquote>
              <p>{e.ask.took(Math.round(data.seconds.before / 5) * 5)}</p>
            </div>
          </Container>
        </section>

        <section className="band" aria-labelledby="statuses-title">
          <Container width="xl">
            <h2 id="statuses-title">{e.statuses.heading(total)}</h2>
            <p className="lead">{e.statuses.lead(total)}</p>
            <div className="scroll" role="region" aria-labelledby="statuses-caption" tabIndex={0}>
              <Table role="table" caption={<span id="statuses-caption">{e.statuses.caption}</span>} className="numbers numbers--statuses">
                <thead role="rowgroup">
                  <tr role="row">
                    {e.statuses.columns.map((column) => (
                      <th key={column} scope="col" role="columnheader">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {STATUSES.map((status) => (
                    <tr key={status} role="row">
                      <th scope="row" role="rowheader">
                        <code>{status}</code>
                      </th>
                      <td role="cell">{e.statuses.meaning[status]}</td>
                      <td role="cell">{data.counts.before[status]}</td>
                      <td role="cell">{data.counts.after[status]}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {e.statuses.verdictLead ? <p>{e.statuses.verdictLead}</p> : null}
            <dl className="verdicts">
              <div>
                <dt>{e.statuses.columns[2]}</dt>
                <dd>
                  {data.explanation.before} {e.statuses.findings(data.findings.before.fail, data.findings.before.review)}
                </dd>
              </div>
              <div>
                <dt>{e.statuses.columns[3]}</dt>
                <dd>
                  {data.explanation.after} {e.statuses.findings(data.findings.after.fail, data.findings.after.review)}
                </dd>
              </div>
            </dl>
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="failed-title">
          <Container width="xl">
            <h2 id="failed-title">{e.failed.heading(data.failed.length)}</h2>
            <p className="lead">{e.failed.lead}</p>
            <Table role="table" caption={<span className="visually-hidden">{e.failed.caption}</span>} className="tools findings">
              <thead role="rowgroup">
                <tr role="row">
                  {e.failed.columns.map((column) => (
                    <th key={column} scope="col" role="columnheader">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.failed.map((row) => (
                  <tr key={row.id} role="row">
                    <th scope="row" role="rowheader">
                      {row.id} {row.name}
                    </th>
                    <td role="cell">
                      <span className="cell-label">{e.failed.columns[1]}: </span>
                      {row.level}
                    </td>
                    <td role="cell">
                      <span className="cell-label">{e.failed.columns[2]}: </span>
                      {row.count}
                    </td>
                    <td role="cell">
                      {row.example ? (
                        <>
                          <code className="selector">{row.example.selector}</code>
                          <span className="finding-message">{row.example.message}</span>
                        </>
                      ) : null}
                    </td>
                    <td role="cell">
                      <span className="cell-label">{e.failed.columns[4]}: </span>
                      {row.after ? <code>{row.after}</code> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {data.afterFailed.length > 0 ? (
              <p className="still">
                {e.failed.still(
                  listCriteria(t.locale, data.afterFailed.map((row) => `${row.id} ${row.name}`)),
                  data.afterFailed.length,
                  data.afterFailed.every((row) => row.since !== null && row.since !== "2.0"),
                )}
              </p>
            ) : null}
          </Container>
        </section>

        <section className="band" aria-labelledby="shape-title">
          <Container width="xl">
            <h2 id="shape-title">{e.shape.heading}</h2>
            <p className="lead">{e.shape.lead}</p>
            <div className="samples">
              <div>
                <h3>{e.shape.row}</h3>
                <CodeBlock code={json(data.row)} language="json" {...copyLabels} />
              </div>
              <div>
                <h3>{e.shape.finding}</h3>
                <CodeBlock code={json(data.finding)} language="json" {...copyLabels} />
              </div>
            </div>
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="evidence-title">
          <Container width="xl">
            <h2 id="evidence-title">{e.evidence.heading}</h2>
            <p className="lead">{e.evidence.lead}</p>
            <h3>{e.evidence.label}</h3>
            <CodeBlock code={json(data.evidence)} language="json" {...copyLabels} />
            <p className="measured">{e.evidence.abridged}</p>
          </Container>
        </section>

        <section className="band band--bark" aria-labelledby="caution-title">
          <Container width="xl">
            <h2 id="caution-title">{e.caution.heading}</h2>
            <p className="caution caution--wide">{e.caution.body(open, data.counts.after.not_checked)}</p>
            <p className="next">
              <Button as="a" href={`${place.home}results/`} status="neutral" size="lg">
                {e.next.results}
              </Button>
              <a href={`${place.home}start/`}>{e.next.start}</a>
            </p>
          </Container>
        </section>
      </main>
    </Layout>
  );
}

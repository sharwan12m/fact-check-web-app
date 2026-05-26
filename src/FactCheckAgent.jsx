import { useState, useRef } from "react";

const COLORS = {
  verified:    { border: "#10b981", icon: "✅" },
  inaccurate:  { border: "#f59e0b", icon: "⚠️" },
  false:       { border: "#ef4444", icon: "❌" },
  unknown:     { border: "#94a3b8", icon: "❓" },
};

function getKey(verdict = "") {
  const v = verdict.toLowerCase();
  if (v === "verified") return "verified";
  if (v === "inaccurate") return "inaccurate";
  if (v === "false") return "false";
  return "unknown";
}

export default function FactChecker() {
  const [file, setFile]       = useState(null);
  const [stage, setStage]     = useState("idle");
  const [results, setResults] = useState([]);
  const [error, setError]     = useState("");
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const fileInputRef = useRef();

  // ── Reset everything so user can start fresh ──
  function handleReset() {
    setFile(null);
    setStage("idle");
    setResults([]);
    setError("");
    setProgress({ current: 0, total: 0 });
    // Clear the file input so the same file can be re-selected
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleFileChange(e) {
    const chosen = e.target.files[0];
    if (!chosen) return;
    // Automatically reset previous results when a new file is picked
    setFile(chosen);
    setStage("idle");
    setResults([]);
    setError("");
    setProgress({ current: 0, total: 0 });
  }

  async function readPdfText(f) {
    return new Promise((resolve, reject) => {
      const load = async () => {
        try {
          const lib = window.pdfjsLib;
          lib.GlobalWorkerOptions.workerSrc =
            "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
          const buf = await f.arrayBuffer();
          const pdf = await lib.getDocument({ data: buf }).promise;
          let text = "";
          for (let i = 1; i <= Math.min(pdf.numPages, 10); i++) {
            const page    = await pdf.getPage(i);
            const content = await page.getTextContent();
            text += content.items.map(it => it.str).join(" ") + "\n";
          }
          resolve(text);
        } catch (e) { reject(e); }
      };
      if (window.pdfjsLib) { load(); return; }
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
      s.onload  = load;
      s.onerror = () => reject(new Error("Failed to load PDF.js"));
      document.head.appendChild(s);
    });
  }

  async function claudePost(body) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": import.meta.env.VITE_ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify(body),
  });
  return res.json();
}

  async function handleCheck() {
    if (!file) return;
    setError(""); setResults([]);
    try {
      // ── 1. Read PDF ──
      setStage("reading");
      const text = await readPdfText(file);
      if (!text.trim()) throw new Error("No text found — PDF may be scanned/image-based.");

      // ── 2. Extract claims ──
      setStage("extracting");
      const extData = await claudePost({
        model: "claude-sonnet-4-20250514",
        max_tokens: 1000,
        messages: [{
          role: "user",
          content: `Extract ALL specific verifiable claims from this text. Focus on statistics, percentages, dates, financial figures, named entities, and technical facts.

Return ONLY a JSON array — no markdown, no explanation:
[{"claim":"exact claim text","type":"statistic|date|financial|technical|other"}]

TEXT:\n${text.slice(0, 6000)}`,
        }],
      });
      const rawExt  = extData.content.map(b => b.text || "").join("");
      const claims  = JSON.parse(rawExt.replace(/```json|```/g, "").trim()).slice(0, 10);

      // ── 3. Verify each claim ──
      setStage("verifying");
      setProgress({ current: 0, total: claims.length });
      const verified = [];

      for (let i = 0; i < claims.length; i++) {
        setProgress({ current: i + 1, total: claims.length });
        let verdict = { verdict: "Unverifiable", explanation: "Could not verify.", correct_fact: null, source: null };
        try {
          const vData = await claudePost({
            model: "claude-sonnet-4-20250514",
            max_tokens: 1000,
            tools: [{ type: "web_search_20250305", name: "web_search" }],
            messages: [{
              role: "user",
              content: `Fact-check this claim via web search: "${claims[i].claim}"

Return ONLY a JSON object — no markdown:
{"verdict":"Verified|Inaccurate|False|Unverifiable","explanation":"brief explanation with actual data","correct_fact":"corrected fact or null","source":"source name/URL or null"}`,
            }],
          });
          const raw2 = vData.content.map(b => b.type === "text" ? b.text : "").join("");
          verdict = JSON.parse(raw2.replace(/```json|```/g, "").trim());
        } catch (_) { /* use default */ }
        verified.push({ claim: claims[i].claim, type: claims[i].type, ...verdict });
        setResults([...verified]);
      }
      setStage("done");
    } catch (e) {
      setError(e.message);
      setStage("error");
    }
  }

  const busy    = stage !== "idle" && stage !== "done" && stage !== "error";
  const counts  = results.reduce((a, r) => { const k = getKey(r.verdict); a[k] = (a[k]||0)+1; return a; }, {});

  // ── Styles ──
  const S = {
    wrap:   { fontFamily: "'Segoe UI',sans-serif", minHeight: "100vh", background: "#0f172a", color: "#f1f5f9" },
    header: { background: "linear-gradient(135deg,#1e3a5f,#0f172a)", borderBottom: "1px solid #1e40af", padding: "24px 32px" },
    inner:  { maxWidth: 860, margin: "0 auto" },
    body:   { maxWidth: 860, margin: "0 auto", padding: "32px 24px" },
    btn:    (active) => ({
      padding: "13px 28px", borderRadius: 10, border: "none", fontSize: 15, fontWeight: 700,
      cursor: active ? "pointer" : "not-allowed", transition: "all .2s",
      background: active ? "linear-gradient(90deg,#0ea5e9,#6366f1)" : "#1e293b",
      color: active ? "#fff" : "#475569",
    }),
    resetBtn: {
      padding: "13px 28px", borderRadius: 10, border: "1px solid #334155",
      background: "#1e293b", color: "#94a3b8", fontSize: 15, fontWeight: 700,
      cursor: "pointer", transition: "all .2s",
    },
  };

  return (
    <div style={S.wrap}>
      {/* Header */}
      <div style={S.header}>
        <div style={S.inner}>
          <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:4 }}>
            <span style={{ fontSize:30 }}>🔍</span>
            <h1 style={{ margin:0, fontSize:24, fontWeight:800, color:"#38bdf8" }}>Fact-Check Agent</h1>
          </div>
          <p style={{ margin:0, color:"#94a3b8", fontSize:13 }}>
            Upload a PDF → AI extracts claims → Live web verification → Flagged report
          </p>
        </div>
      </div>

      <div style={S.body}>

        {/* ── Upload zone ── */}
        <div
          onClick={() => !busy && fileInputRef.current.click()}
          style={{
            border: `2px dashed ${file ? "#38bdf8" : "#334155"}`,
            borderRadius: 12, padding: "28px 24px", textAlign: "center",
            cursor: busy ? "default" : "pointer",
            background: file ? "rgba(56,189,248,.05)" : "#1e293b",
            marginBottom: 20, transition: "all .2s",
          }}
        >
          <input ref={fileInputRef} type="file" accept=".pdf"
            style={{ display:"none" }} onChange={handleFileChange} />
          <div style={{ fontSize:36, marginBottom:6 }}>{file ? "📄" : "📁"}</div>
          {file ? (
            <>
              <div style={{ fontWeight:700, color:"#38bdf8", fontSize:15 }}>{file.name}</div>
              <div style={{ color:"#64748b", fontSize:12, marginTop:3 }}>
                {(file.size/1024).toFixed(1)} KB
                {!busy && <span style={{ color:"#0ea5e9" }}> · Click to change file</span>}
              </div>
            </>
          ) : (
            <>
              <div style={{ fontWeight:600, color:"#cbd5e1", fontSize:14 }}>Click to upload a PDF</div>
              <div style={{ color:"#475569", fontSize:12, marginTop:3 }}>Supports text-based PDFs · up to 10 pages</div>
            </>
          )}
        </div>

        {/* ── Action buttons ── */}
        <div style={{ display:"flex", gap:12, marginBottom:28 }}>
          <button
            onClick={handleCheck}
            disabled={!file || busy}
            style={{ ...S.btn(!busy && !!file), flex:1 }}
          >
            {stage === "reading"    ? "📖 Reading PDF…"
            : stage === "extracting"? "🧠 Extracting claims…"
            : stage === "verifying" ? `🌐 Verifying ${progress.current} / ${progress.total}…`
            : stage === "done"      ? "🔁 Re-run on same PDF"
            :                         "🚀 Run Fact Check"}
          </button>

          {/* ── NEW: Upload New PDF button — visible once a check is done or errored ── */}
          {(stage === "done" || stage === "error") && (
            <button onClick={handleReset} style={S.resetBtn}>
              📂 Upload New PDF
            </button>
          )}
        </div>

        {/* ── Progress bar ── */}
        {stage === "verifying" && (
          <div style={{ marginBottom:24 }}>
            <div style={{ background:"#1e293b", borderRadius:8, overflow:"hidden", height:8 }}>
              <div style={{
                width:`${(progress.current/progress.total)*100}%`, height:"100%",
                background:"linear-gradient(90deg,#0ea5e9,#6366f1)", transition:"width .3s",
              }}/>
            </div>
            <div style={{ textAlign:"center", color:"#64748b", fontSize:12, marginTop:6 }}>
              Verifying claim {progress.current} of {progress.total} using live web search…
            </div>
          </div>
        )}

        {/* ── Error ── */}
        {stage === "error" && (
          <div style={{ background:"#450a0a", border:"1px solid #ef4444", borderRadius:10,
            padding:"14px 18px", marginBottom:24, color:"#fca5a5", fontSize:14 }}>
            ❌ <strong>Error:</strong> {error}
          </div>
        )}

        {/* ── Summary cards ── */}
        {results.length > 0 && (
          <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:12, marginBottom:28 }}>
            {[
              { label:"Verified",   key:"verified",   emoji:"✅", color:"#10b981" },
              { label:"Inaccurate", key:"inaccurate",  emoji:"⚠️", color:"#f59e0b" },
              { label:"False",      key:"false",       emoji:"❌", color:"#ef4444" },
              { label:"Unclear",    key:"unknown",     emoji:"❓", color:"#94a3b8" },
            ].map(s => (
              <div key={s.key} style={{ background:"#1e293b", borderRadius:10,
                padding:"14px 10px", textAlign:"center", border:`1px solid ${s.color}33` }}>
                <div style={{ fontSize:22, marginBottom:2 }}>{s.emoji}</div>
                <div style={{ fontSize:24, fontWeight:800, color:s.color }}>{counts[s.key]||0}</div>
                <div style={{ fontSize:12, color:"#64748b" }}>{s.label}</div>
              </div>
            ))}
          </div>
        )}

        {/* ── Results ── */}
        {results.map((r, i) => {
          const style = COLORS[getKey(r.verdict)];
          return (
            <div key={i} style={{
              background:"#1e293b", border:`1px solid ${style.border}`,
              borderLeft:`4px solid ${style.border}`, borderRadius:10,
              padding:"16px 18px", marginBottom:12,
            }}>
              <div style={{ display:"flex", gap:10, alignItems:"flex-start" }}>
                <span style={{ fontSize:18, flexShrink:0, marginTop:2 }}>{style.icon}</span>
                <div style={{ flex:1 }}>
                  <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:6 }}>
                    <span style={{ background:style.border, color:"#fff",
                      padding:"2px 10px", borderRadius:20, fontSize:10, fontWeight:700, textTransform:"uppercase" }}>
                      {r.verdict}
                    </span>
                    <span style={{ background:"#334155", color:"#94a3b8",
                      padding:"2px 10px", borderRadius:20, fontSize:10 }}>
                      {r.type}
                    </span>
                  </div>
                  <div style={{ fontWeight:600, color:"#e2e8f0", fontSize:14, marginBottom:6, lineHeight:1.4 }}>
                    "{r.claim}"
                  </div>
                  <div style={{ color:"#94a3b8", fontSize:13, lineHeight:1.5 }}>{r.explanation}</div>
                  {r.correct_fact && (
                    <div style={{ marginTop:10, background:"#0f172a", borderRadius:8,
                      padding:"9px 13px", borderLeft:`3px solid ${style.border}` }}>
                      <span style={{ fontWeight:700, color:"#38bdf8", fontSize:11 }}>CORRECT FACT: </span>
                      <span style={{ color:"#cbd5e1", fontSize:13 }}>{r.correct_fact}</span>
                    </div>
                  )}
                  {r.source && (
                    <div style={{ marginTop:8, color:"#475569", fontSize:12 }}>
                      📌 Source: <span style={{ color:"#0ea5e9" }}>{r.source}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {stage === "done" && results.length === 0 && (
          <div style={{ textAlign:"center", color:"#64748b", padding:40 }}>
            No verifiable claims found in this PDF.
          </div>
        )}
      </div>
    </div>
  );
}
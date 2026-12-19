import { CanvasInsertEdge } from "./CanvasInsertEdge";
import { CanvasInsertion } from "./canvasInsertion";
import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, CircleCheck, Database, GitBranch, Globe, Maximize2, Network, Play, Terminal, Timer, Trash2, Unplug, Workflow, ZoomIn, ZoomOut } from "lucide-react";
import { applyNodeChanges, Background, Handle, MarkerType, Position, ReactFlow, type Connection, type Edge, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import { Button, Select, useI18n } from "@unfour/ui";
import type { FlowDefinition, FlowRun } from "@unfour/command-client";
import { definitionToGraph, graphToDefinition, isCanvasConnectionValid, insertCanvasStep, START, type CanvasNode } from "./canvasGraph";
import { readPinnedLayout } from "./canvasLayout";
import { useCanvasViewport } from "./useCanvasViewport";
import { newStep, type Resources } from "./model";
import { nodeSummary } from "./nodeSummary";
import { flowDisplayStatus } from "./runStatus";
import { conditionRoute, runConditions } from "./runConditions";
import "@xyflow/react/dist/style.css";
import "./flowCanvas.css";

function StepNode({ data, selected }: NodeProps<CanvasNode>) {
  const { t } = useI18n();
  const step = data.step;
  const kind = step?.kind === "action" ? step.action.capability : step?.kind;
  const Icon = kind === "api" ? Globe : (kind === "database" || kind === "redis") ? Database : kind === "ssh" ? Terminal : kind === "condition" ? GitBranch : kind === "wait" || kind === "waitUntil" ? Timer : data.virtual === "start" ? Play : data.virtual === "end" ? CircleCheck : ArrowRightLeft;
  return <div data-status={data.status} data-kind={kind ?? data.virtual} className={`flow-canvas-node${selected ? " is-selected" : ""}`}>
    {data.virtual !== "start" && <Handle id="in" type="target" position={Position.Left} />}
    <div className="flow-node-heading">
      <span className="flow-node-icon"><Icon aria-hidden="true" size={15} /></span>
      <span className="flow-node-kind">{step ? t(`flow.${kind}`) : t(`flow.canvas.${data.virtual}`)}</span>
      {step && <span className="flow-node-order">{String(data.order + 1).padStart(2, "0")}</span>}
    </div>
    {step && <div className="flow-node-title truncate" title={step.name}>{step.name}</div>}
    {data.summary && <div className="flow-node-summary line-clamp-2" title={data.summary}>{data.summary}</div>}
    {data.status && <div className="flow-node-status" role="status">{t(`flow.status.${data.status}`)}</div>}
    {data.virtual !== "end" && (step?.kind === "condition" ? <>
      <span className="flow-canvas-port flow-canvas-true">{t("flow.canvas.true")}</span>
      <Handle id="true" type="source" position={Position.Right} style={{ top: "35%" }} />
      <span className="flow-canvas-port flow-canvas-false">{t("flow.canvas.false")}</span>
      <Handle id="false" type="source" position={Position.Right} style={{ top: "75%" }} />
    </> : <Handle id="next" type="source" position={Position.Right} isConnectable={data.virtual !== "start"} />)}
  </div>;
}
const edgeTypes = { insert: CanvasInsertEdge };
const nodeTypes = { flowStep: StepNode };

export function FlowCanvas({ definition, onChange, disabled = false, readOnly = false, selected, onSelect, onEditStep, onRemove, run: projectedRun, resources }: {
  resources?: Resources; selected: string | null; onSelect: (id: string | null) => void; onEditStep: (id: string) => void; onRemove: (id: string) => void; run?: FlowRun;
  definition: FlowDefinition; onChange: (definition: FlowDefinition) => void; disabled?: boolean; readOnly?: boolean;
}) {
  const { t } = useI18n();
  disabled = disabled || readOnly;
  const [presentation, setPresentation] = useState<CanvasNode[]>([]);
  const layoutKey = definition.id ? "unfour.flow.canvas." + JSON.stringify([definition.workspaceId, definition.id]) : null;
  const [layout, setLayout] = useState(() => readPinnedLayout(layoutKey));
  const [anchors, setAnchors] = useState(layout);
  const [moving, setMoving] = useState(false);
  const [showConnections, setShowConnections] = useState(false);
  const canHighlightEdges = !readOnly || Boolean(projectedRun);
  const connectionsAvailable = selected !== null && canHighlightEdges;
  if (showConnections && !connectionsAvailable) setShowConnections(false);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [instance, setInstance] = useState<ReactFlowInstance<CanvasNode, Edge> | null>(null);
  const { viewport, draggingRef } = useCanvasViewport(instance, selected === START && !readOnly ? null : selected);
  useEffect(() => {
    if (moving || !layoutKey || !Object.keys(layout).length) return;
    try { localStorage.setItem(layoutKey, JSON.stringify(layout)); }
    catch { /* The current editor still retains its positions when storage is unavailable. */ }
  }, [moving, layoutKey, layout]);
  const graph = useMemo(() => definitionToGraph(definition, anchors), [definition, anchors]);
  const viewingConnections = showConnections && connectionsAvailable;
  const connectedEdges = viewingConnections ? graph.edges.filter((edge) => edge.source === selected || edge.target === selected) : [];
  const connectedNodes = new Set([selected, ...connectedEdges.flatMap((edge) => [edge.source, edge.target])]);
  const insertionEdge = graph.edges.find((edge) => edge.id === selectedEdge) ?? graph.edges[graph.edges.length - 1];
  const branchResults = new Map(projectedRun && runConditions(projectedRun)
    .map((condition) => [condition.definition.id, conditionRoute(projectedRun, condition, t)]));
  const nodes = graph.nodes.map((node) => {
    const previous = presentation.find((item) => item.id === node.id);
    const recordedStep = projectedRun?.steps.find((step) => step.stepId === node.id);
    return {
      ...node,
      className: viewingConnections ? (connectedNodes.has(node.id) ? "flow-related" : "flow-unrelated") : undefined,
      position: Object.prototype.hasOwnProperty.call(layout, node.id) ? layout[node.id] : node.position,
      data: {
        ...node.data,
        summary: branchResults.get(node.id) ?? (node.data.step ? nodeSummary(node.data.step, definition.steps, resources, t) : undefined),
        status: recordedStep && flowDisplayStatus(recordedStep),
      },
      measured: previous?.measured,
      selected: node.id === selected,
      ariaLabel: node.data.step?.name ?? t(`flow.canvas.${node.data.virtual}`),
    };
  });
  const selectedStep = definition.steps.find((step) => step.id === selected);
  const nodeLabels = new Map(nodes.map((node) => [node.id, node.ariaLabel]));
  const edges = graph.edges.map((edge) => {
    const branch = edge.sourceHandle === "true" || edge.sourceHandle === "false"
      ? t(`flow.canvas.${edge.sourceHandle}`) : undefined;
    const description = [nodeLabels.get(edge.source), branch, "→", nodeLabels.get(edge.target) ?? edge.target]
      .filter(Boolean).join(" ");
    const related = viewingConnections && (edge.source === selected || edge.target === selected);
    return { ...edge, type: readOnly ? "default" : "insert", label: branch, ariaLabel: description,
      className: viewingConnections ? (related ? "flow-related" : "flow-unrelated") : undefined,
      data: { description }, selected: canHighlightEdges && edge.id === selectedEdge, markerEnd: {
        type: MarkerType.ArrowClosed, color: related ? "var(--u-color-primary)" : undefined,
      } };
  });
  function editGraph(action: () => FlowDefinition) {
    try {
      const next = action();
      setInvalid(false);
      onChange(next);
      return true;
    } catch {
      setInvalid(true);
      return false;
    }
  }
  function connect(connection: Connection) {
    if (disabled || !isCanvasConnectionValid(definition, connection)) return;
    const edges = graph.edges.filter((edge) => edge.source !== connection.source || edge.sourceHandle !== connection.sourceHandle);
    editGraph(() => graphToDefinition(definition, { ...graph, edges: [...edges, { ...connection, id: `${connection.source}:${connection.sourceHandle}` }] }));
  }
  function insertOn(edgeId: string, kind: string) {
    if (disabled || !kind) return;
    const step = newStep(kind, t(`flow.${kind}`));
    if (editGraph(() => insertCanvasStep(definition, edgeId, step))) {
      onEditStep(step.id);
      setSelectedEdge(null);
    }
  }
  return <section className="flow-canvas flex min-h-0 min-w-0 flex-1 flex-col border-b border-[var(--u-color-border)]" aria-label={t("flow.canvas.title")}
    onKeyDown={(event) => {
      if (event.key === "Escape" && !event.defaultPrevented && viewingConnections) {
        event.stopPropagation();
        setShowConnections(false);
      }
    }}>
    <div className="flow-canvas-toolbar flex flex-wrap items-center gap-1.5">
      <Button variant="ghost" size="sm" className="aria-pressed:bg-[var(--u-color-primary-soft)] aria-pressed:text-[var(--u-color-primary)]"
        aria-pressed={viewingConnections} disabled={!connectionsAvailable}
        title={t(!canHighlightEdges ? "flow.runProjectionUnavailable" : viewingConnections ? "flow.canvas.exitConnections" : "flow.canvas.connections")}
        onClick={() => setShowConnections(!viewingConnections)}><Network aria-hidden="true" size={14} />{t("flow.canvas.connections")}</Button>
      {!readOnly && <><Button variant="ghost" size="sm" disabled={disabled || !selectedStep || definition.steps.length <= 1} onClick={() => {
        if (selectedStep) onRemove(selectedStep.id);
      }}><Trash2 aria-hidden="true" size={13} />{t("flow.canvas.remove")}</Button>
      <Button variant="ghost" size="sm" disabled={disabled || !graph.edges.some((edge) => edge.id === selectedEdge && edge.deletable)} onClick={() => {
        editGraph(() => graphToDefinition(definition, { ...graph, edges: graph.edges.filter((edge) => edge.id !== selectedEdge) }));
        setSelectedEdge(null);
      }}><Unplug aria-hidden="true" size={13} />{t("flow.canvas.disconnect")}</Button><span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--u-color-border)]" /></>}
      {!readOnly && <Button variant="ghost" size="sm" disabled={disabled} onClick={() => {
        setAnchors(layout);
        requestAnimationFrame(() => void instance?.fitView({ padding: 0.12, maxZoom: 1 }));
      }}><Workflow aria-hidden="true" size={13} />{t("flow.canvas.arrange")}</Button>}
      <Button variant="ghost" size="sm" aria-label={t("flow.canvas.zoomIn")} title={t("flow.canvas.zoomIn")} onClick={() => void instance?.zoomIn()}><ZoomIn aria-hidden="true" size={14} /></Button>
      <Button variant="ghost" size="sm" aria-label={t("flow.canvas.zoomOut")} title={t("flow.canvas.zoomOut")} onClick={() => void instance?.zoomOut()}><ZoomOut aria-hidden="true" size={14} /></Button>
      <Button variant="ghost" size="sm" onClick={() => void instance?.fitView()}><Maximize2 aria-hidden="true" size={13} />{t("flow.canvas.fit")}</Button>
    </div>
    {!readOnly && <details className="flow-canvas-advanced"><summary className="text-xs">{t("flow.advanced")}</summary><label className="flex items-center gap-2 pb-2 text-xs"><span className="shrink-0">{t("flow.canvas.insertOn")}</span><Select aria-label={t("flow.canvas.insertOn")} value={insertionEdge.id} options={edges.map((edge) => ({ value: edge.id, label: edge.ariaLabel }))} onChange={(event) => setSelectedEdge(event.target.value)} /></label>
      <Select className="mb-2 !w-40" aria-label={t("flow.addStep")} value="" disabled={disabled || definition.steps.length >= 100} options={[
        { value: "", label: t("flow.canvas.add") },
        ...["api", "database", "redis", "ssh", "condition", "waitUntil", "wait"].map((value) => ({ value, label: t(`flow.${value}`) })),
      ]} onChange={(event) => insertOn(insertionEdge.id, event.target.value)} /></details>}
    <p className="flow-canvas-help text-xs text-[var(--u-color-text-muted)]">{t(readOnly ? "flow.runCanvasHelp" : "flow.canvas.help")}</p>
    {invalid && <p role="alert" className="px-2 text-xs text-[var(--u-color-danger)]">{t("flow.canvas.invalid")}</p>}
    <div ref={viewport} className="min-h-64 flex-1">
      <CanvasInsertion.Provider value={{ disabled: disabled || definition.steps.length >= 100, insert: insertOn }}>
      <ReactFlow<CanvasNode, Edge> nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={setInstance} fitView minZoom={0.15} maxZoom={2}
        nodesConnectable={!disabled} nodesDraggable={!disabled} edgesReconnectable={false} deleteKeyCode={null}
        onNodeDragStart={() => { draggingRef.current = true; setMoving(true); }}
        onNodeDragStop={() => { draggingRef.current = false; setMoving(false); }}
        onNodesChange={(changes) => {
          setPresentation(applyNodeChanges(changes, nodes));
          const selection = changes.find((change) => change.type === "select" && change.selected);
          if (selection?.type === "select") { onSelect(selection.id); setSelectedEdge(null); }
          if (changes.some((change) => change.type === "position" && change.position)) setLayout((previous) => {
            const next = { ...previous };
            for (const change of changes) if (change.type === "position" && change.position) next[change.id] = change.position;
            return next;
          });
        }}
        onNodeClick={(_, node) => { onSelect(node.id); setSelectedEdge(null); }}
        onEdgeClick={(_, edge) => { setSelectedEdge(edge.id); onSelect(null); }}
        onPaneClick={() => { onSelect(null); setSelectedEdge(null); }}
        isValidConnection={(connection) => !disabled && isCanvasConnectionValid(definition, connection)} onConnect={connect}>
        <Background gap={20} size={1} />
      </ReactFlow>
      </CanvasInsertion.Provider>
    </div>
  </section>;
}

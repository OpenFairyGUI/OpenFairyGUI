import { RelationType, TransitionActionType } from '../constants.js';
import { type ProjectDiagnostic, sortProjectDiagnostics } from '../validation.js';
import type { UamComponentModel, UamControllerModel, UamDisplayNode, UamProject } from './model.js';

export const UAM_CRAFT_RULES = [
	'css-stretch-trap',
	'relation-cycle',
	'button-scale-pivot-zero',
	'scaled-node-pivot-zero',
	'gear-text-icon-missing-default',
] as const;

export type UamCraftRule = (typeof UAM_CRAFT_RULES)[number];

export interface LintUamProjectOptions {
	/** Subset of craft rules to run. Defaults to all rules (respecting `includeHeuristics`). */
	rules?: readonly UamCraftRule[];
	/**
	 * Include lower-confidence heuristic warnings (currently `scaled-node-pivot-zero`).
	 * Defaults to `true` unless explicitly set to `false`; explicitly naming a rule in `rules` always runs it.
	 */
	includeHeuristics?: boolean;
}

const COMPONENT_SELF_VERTEX = '__self__';

function isZeroPivot(pivot: { x: number; y: number } | undefined): boolean {
	return (pivot?.x ?? 0) === 0 && (pivot?.y ?? 0) === 0;
}

function canonicalCycleKey(cycle: readonly string[]): string {
	// cycle is [v0, v1, ..., vk-1] without repeating v0 at the end.
	if (cycle.length <= 1) return cycle.join('->');
	let bestIndex = 0;
	for (let index = 1; index < cycle.length; index += 1) {
		for (let offset = 0; offset < cycle.length; offset += 1) {
			const candidate = cycle[(index + offset) % cycle.length]!;
			const currentBest = cycle[(bestIndex + offset) % cycle.length]!;
			const cmp = candidate.localeCompare(currentBest);
			if (cmp < 0) {
				bestIndex = index;
				break;
			}
			if (cmp > 0) break;
		}
	}
	const rotated: string[] = [];
	for (let offset = 0; offset < cycle.length; offset += 1) {
		rotated.push(cycle[(bestIndex + offset) % cycle.length]!);
	}
	return rotated.join(' -> ');
}

function detectRelationCycles(
	component: UamComponentModel,
	componentPath: string,
	packageId: string,
	resourceId: string,
	diagnostics: ProjectDiagnostic[],
): void {
	const nodeIndexById = new Map<string, number>();
	for (const [index, node] of component.displayList.entries()) {
		if (!nodeIndexById.has(node.id)) nodeIndexById.set(node.id, index);
	}

	const adjacency = new Map<string, string[]>();
	const addEdge = (from: string, to: string) => {
		let targets = adjacency.get(from);
		if (!targets) {
			targets = [];
			adjacency.set(from, targets);
		}
		if (!targets.includes(to)) targets.push(to);
	};

	for (const relation of component.relations ?? []) {
		if (relation.targetNodeId && nodeIndexById.has(relation.targetNodeId)) {
			addEdge(COMPONENT_SELF_VERTEX, relation.targetNodeId);
		}
	}
	for (const node of component.displayList) {
		for (const relation of node.relations) {
			const target = relation.targetNodeId || COMPONENT_SELF_VERTEX;
			if (target === COMPONENT_SELF_VERTEX || nodeIndexById.has(target)) {
				addEdge(node.id, target);
			}
		}
	}

	const vertices = [COMPONENT_SELF_VERTEX, ...component.displayList.map((node) => node.id)];
	const seenCycles = new Set<string>();
	const visiting = new Set<string>();
	const stack: string[] = [];

	// Track fully explored vertices to avoid exponential blowup while catching elementary cycles.
	const globalExplored = new Set<string>();
	const boundedDfs = (vertex: string): void => {
		visiting.add(vertex);
		stack.push(vertex);
		for (const next of adjacency.get(vertex) ?? []) {
			const cycleStart = stack.indexOf(next);
			if (cycleStart >= 0) {
				const rawCycle = stack.slice(cycleStart);
				const key = canonicalCycleKey(rawCycle);
				if (!seenCycles.has(key)) {
					seenCycles.add(key);
					const anchor = rawCycle[0]!;
					const isSelf = anchor === COMPONENT_SELF_VERTEX;
					const nodeIndex = isSelf ? -1 : (nodeIndexById.get(anchor) ?? -1);
					const chain = [...rawCycle, anchor].join(' -> ');
					diagnostics.push({
						severity: 'warning',
						code: 'craft_relation_cycle',
						path:
							isSelf || nodeIndex < 0
								? `${componentPath}.relations`
								: `${componentPath}.displayList[${nodeIndex}].relations`,
						message: `Relation dependency cycle detected: ${chain}.`,
						packageId,
						resourceId,
						...(isSelf ? {} : { nodeId: anchor }),
					});
				}
				continue;
			}
			if (!globalExplored.has(next)) {
				boundedDfs(next);
			}
		}
		stack.pop();
		visiting.delete(vertex);
		globalExplored.add(vertex);
	};

	for (const vertex of vertices) {
		if (!globalExplored.has(vertex)) boundedDfs(vertex);
	}
}

function hasGearSizeScaleChange(node: UamDisplayNode): boolean {
	for (const gear of node.gears) {
		if (gear.kind !== 'size') continue;
		if (gear.defaultValue !== null && (gear.defaultValue.scaleX !== 1 || gear.defaultValue.scaleY !== 1)) {
			return true;
		}
		for (const state of gear.states) {
			if (state.value !== null && (state.value.scaleX !== 1 || state.value.scaleY !== 1)) {
				return true;
			}
		}
	}
	return false;
}

function getBlock6GearInitialProperty(node: UamDisplayNode, gearKind: 'text' | 'icon'): string | null {
	if (gearKind === 'text') {
		if (node.kind === 'text' || node.kind === 'richText' || node.kind === 'textInput') {
			return !node.autoClearText && node.text !== '' ? 'text' : null;
		}
		if (node.kind === 'button' || node.kind === 'label') {
			return node.title !== '' ? 'title' : null;
		}
		if (node.kind === 'comboBox') {
			if (node.title !== '') return 'title';
			// GComboBox.setup_afterAdd initializes this.text = this._items[0] when title is omitted and items is non-empty.
			return (node.items[0] ?? '') !== '' ? 'items[0]' : null;
		}
		if (node.kind === 'component') {
			const inst = node.instanceProperties;
			if (!inst) return null;
			if (inst.extensionType === 'Button' || inst.extensionType === 'Label') {
				return inst.title !== '' ? 'title' : null;
			}
			if (inst.extensionType === 'ComboBox') {
				if (inst.title !== '') return 'title';
				return !inst.autoClearItems && (inst.items[0]?.title ?? '') !== '' ? 'items[0].title' : null;
			}
		}
		return null;
	}
	// GearIcon: GLoader/GLoader3D read url in Setup_BeforeAdd (block 5) before GearIcon.Init(),
	// so only Block-6 extension instances (Button/Label/ComboBox) lose their initial icon on uncovered pages.
	if (node.kind === 'button' || node.kind === 'label' || node.kind === 'comboBox') {
		return node.icon !== '' ? 'icon' : null;
	}
	if (node.kind === 'component') {
		const inst = node.instanceProperties;
		if (
			inst &&
			(inst.extensionType === 'Button' || inst.extensionType === 'Label' || inst.extensionType === 'ComboBox') &&
			inst.icon !== ''
		) {
			return 'icon';
		}
	}
	return null;
}

/**
 * Run opt-in FairyGUI UI craft diagnostics without modifying `validateUamProject()`'s blocking error contract.
 * Returns deterministically sorted `warning` diagnostics.
 */
export function lintUamProject(project: UamProject, options: LintUamProjectOptions = {}): ProjectDiagnostic[] {
	const enabledRules = new Set<UamCraftRule>(
		options.rules !== undefined
			? options.rules
			: options.includeHeuristics === false
				? UAM_CRAFT_RULES.filter((rule) => rule !== 'scaled-node-pivot-zero')
				: UAM_CRAFT_RULES,
	);
	const diagnostics: ProjectDiagnostic[] = [];

	for (const [pkgIndex, pkg] of project.packages.entries()) {
		for (const [resourceIndex, resource] of pkg.resources.entries()) {
			if (resource.kind !== 'component') continue;
			const component = resource.component;
			const componentPath = `packages[${pkgIndex}].resources[${resourceIndex}].component`;

			if (
				enabledRules.has('button-scale-pivot-zero') &&
				component.properties.extensionType === 'Button' &&
				component.properties.downEffect === 2 &&
				isZeroPivot(component.properties.pivot)
			) {
				diagnostics.push({
					severity: 'warning',
					code: 'craft_button_scale_pivot_zero',
					path: `${componentPath}.properties.pivot`,
					message:
						'Button component uses downEffect=2 (scale) with root pivot (0, 0); FairyGUI runtime/editor implicitly overrides pivot to (0.5, 0.5) on press.',
					packageId: pkg.id,
					resourceId: resource.id,
				});
			}

			if (enabledRules.has('relation-cycle')) {
				detectRelationCycles(component, componentPath, pkg.id, resource.id, diagnostics);
			}

			const transitionAnimatedNodeReasons = new Map<string, Set<string>>();
			if (enabledRules.has('scaled-node-pivot-zero')) {
				for (const transition of component.transitions) {
					for (const item of transition.items) {
						if (!item.targetNodeId) continue;
						if (
							item.actionType !== TransitionActionType.Scale &&
							item.actionType !== TransitionActionType.Rotation
						)
							continue;
						let reasons = transitionAnimatedNodeReasons.get(item.targetNodeId);
						if (!reasons) {
							reasons = new Set<string>();
							transitionAnimatedNodeReasons.set(item.targetNodeId, reasons);
						}
						reasons.add(
							item.actionType === TransitionActionType.Scale
								? `Scale transition "${transition.name}"`
								: `Rotation transition "${transition.name}"`,
						);
					}
				}
			}

			const controllerByName = new Map<string, UamControllerModel>();
			if (enabledRules.has('gear-text-icon-missing-default')) {
				for (const controller of component.controllers) {
					if (!controllerByName.has(controller.name)) controllerByName.set(controller.name, controller);
				}
			}

			for (const [nodeIndex, node] of component.displayList.entries()) {
				const nodePath = `${componentPath}.displayList[${nodeIndex}]`;

				if (enabledRules.has('css-stretch-trap')) {
					const byTarget = new Map<string, Set<number>>();
					for (const relation of node.relations) {
						const targetKey = relation.targetNodeId || '';
						let types = byTarget.get(targetKey);
						if (!types) {
							types = new Set<number>();
							byTarget.set(targetKey, types);
						}
						types.add(relation.type);
					}
					for (const [targetKey, types] of byTarget.entries()) {
						const targetLabel = targetKey ? `node "${targetKey}"` : 'parent container';
						if (types.has(RelationType.Left_Left) && types.has(RelationType.Right_Right)) {
							diagnostics.push({
								severity: 'warning',
								code: 'craft_css_stretch_trap',
								path: `${nodePath}.relations`,
								message: `Display node "${node.id}" binds both Left_Left and Right_Right to ${targetLabel}, which shifts position instead of stretching width in FairyGUI (use Width, Size, or LeftExt/RightExt instead).`,
								packageId: pkg.id,
								resourceId: resource.id,
								nodeId: node.id,
							});
						}
						if (types.has(RelationType.Top_Top) && types.has(RelationType.Bottom_Bottom)) {
							diagnostics.push({
								severity: 'warning',
								code: 'craft_css_stretch_trap',
								path: `${nodePath}.relations`,
								message: `Display node "${node.id}" binds both Top_Top and Bottom_Bottom to ${targetLabel}, which shifts position instead of stretching height in FairyGUI (use Height, Size, or TopExt/BottomExt instead).`,
								packageId: pkg.id,
								resourceId: resource.id,
								nodeId: node.id,
							});
						}
					}
				}

				if (enabledRules.has('scaled-node-pivot-zero') && isZeroPivot(node.pivot)) {
					const reasons = new Set<string>(transitionAnimatedNodeReasons.get(node.id) ?? []);
					if (hasGearSizeScaleChange(node)) reasons.add('GearSize scale change');
					if (reasons.size > 0) {
						diagnostics.push({
							severity: 'warning',
							code: 'craft_scaled_node_pivot_zero',
							path: `${nodePath}.pivot`,
							message: `Heuristic warning: display node "${node.id}" uses ${[...reasons].sort().join(', ')} while its pivot remains (0, 0).`,
							packageId: pkg.id,
							resourceId: resource.id,
							nodeId: node.id,
						});
					}
				}

				if (enabledRules.has('gear-text-icon-missing-default')) {
					for (const [gearIndex, gear] of node.gears.entries()) {
						if ((gear.kind !== 'text' && gear.kind !== 'icon') || gear.defaultValue !== null) continue;
						const controller = controllerByName.get(gear.controllerName);
						if (!controller || controller.pages.length === 0) continue;
						const coveredPageIds = new Set(
							gear.states.filter((state) => state.value !== null).map((state) => state.pageId),
						);
						const uncoveredPages = controller.pages.filter((page) => !coveredPageIds.has(page.id));
						if (uncoveredPages.length === 0) continue;
						const initialProp = getBlock6GearInitialProperty(node, gear.kind);
						if (!initialProp) continue;
						const gearLabel = gear.kind === 'text' ? 'GearText' : 'GearIcon';
						diagnostics.push({
							severity: 'warning',
							code: 'craft_gear_text_icon_missing_default',
							path: `${nodePath}.gears[${gearIndex}].defaultValue`,
							message: `Display node "${node.id}" binds ${gearLabel} to controller "${gear.controllerName}" without defaultValue while page(s) [${uncoveredPages.map((page) => page.id).join(', ')}] are uncovered; official FairyGUI runtimes initialize ${gearLabel} in setup_afterAdd before reading Block-6 ${initialProp}, overwriting the initial value on uncovered pages. Set defaultValue explicitly to preserve it.`,
							packageId: pkg.id,
							resourceId: resource.id,
							nodeId: node.id,
						});
					}
				}
			}
		}
	}

	return sortProjectDiagnostics(diagnostics);
}

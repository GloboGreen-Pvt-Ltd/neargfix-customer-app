import React, { useEffect, useState } from 'react';
import { View, ScrollView, useWindowDimensions } from 'react-native';
import { Loader } from '../../../components/ui';
import { getScreeningQuestions, getConditionGroups, getConditionOptions, getFunctionalIssues } from '../../../api/masterData';
import { BRAND, BRAND_FLOW } from '../../../theme/brand';
import { FlowCta, useHideStackHeader } from '../service-booking-customer/FlowChrome';
import { SellStepHeader, EditBanner, SellStepBar } from './SellStepChrome';
import { useSellDraft, restoredState } from './sellDraft';
import {
  ConditionGroupsSection, FunctionalIssuesSection, ScreeningSection, applyPick, categoryKey, pruneList, pruneMap,
  seedAnswers, seedConditions, seedIssues, toSubmission, useConditionMaster,
} from '../../../components/deviceCondition';

// Sell step 1 — Device Condition: screening questions, the screen / body
// condition groups and functional issues on one page. This page is the MASTER
// design: the UI and questionnaire live in components/deviceCondition (identical
// in the Partner and Employee apps). Same APIs, fallbacks, per-category issue
// set, draft restore, edit pre-selection and params as before; Continue → SellDeviceConfig.
const MASTER_API = { getScreeningQuestions, getConditionGroups, getConditionOptions, getFunctionalIssues };

export default function SellScreeningScreen({ navigation, route }) {
  const params = route.params || {};
  useHideStackHeader(navigation);
  const { width } = useWindowDimensions();
  const { device, workingCondition, editSellOrderId, editHints } = params;
  const flow = workingCondition === 'DEAD' ? 'DEAD' : 'WORKING';
  const isEditing = !!editSellOrderId;
  const { loading, questions, groups, optsByGroup, issues } = useConditionMaster(MASTER_API, device?.categoryId, flow, categoryKey(device, params));
  const [answers, setAnswers] = useState({});
  const [selected, setSelected] = useState({}); // groupId -> {id, optionId, label, groupCode, groupName}
  const [picked, setPicked] = useState([]); // functional issue ids
  useSellDraft(route, { answers, selected, picked });

  // Once loaded: edit pre-selection, then "Continue Selling" restores this step's
  // saved picks (only those that belong to this category's question set).
  useEffect(() => {
    if (loading) return;
    if (isEditing) {
      setAnswers(seedAnswers(questions, editHints?.screeningAnswers || []));
      setSelected(seedConditions(groups, optsByGroup, editHints?.conditions || []));
      setPicked(seedIssues(issues, editHints?.issues || []));
    }
    const r = restoredState(route);
    if (r) {
      if (r.answers) setAnswers(pruneMap(r.answers, questions.map((q) => q.id)));
      if (r.selected) setSelected(pruneMap(r.selected, groups.map((g) => g.id)));
      if (r.picked) setPicked(pruneList(r.picked, issues.map((it) => it.id)));
    }
  }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const header = <SellStepHeader step={1} onBack={() => navigation.goBack()} />;
  if (loading) return <View style={{ flex: 1, backgroundColor: BRAND.bg }}>{header}<Loader /></View>;

  const toggleIssue = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const continueDisabled = questions.some((q) => !answers[q.id]) || groups.some((g) => !selected[g.id]);
  const tileCols = width >= 700 ? 5 : 3; // every picture group: same columns → same tile size

  const onContinue = () => navigation.navigate('SellDeviceConfig', {
    ...params,
    device,
    workingCondition,
    ...toSubmission({ questions, answers, selected, issues, picked }),
  });

  return (
    <View style={{ flex: 1, backgroundColor: BRAND.bg }}>
      {header}
      <ScrollView contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 20 }}>
        {isEditing ? <EditBanner text="Your previous answers and condition picks are pre-selected — change any below." /> : null}
        <ScreeningSection questions={questions} answers={answers} onAnswer={(id, opt) => setAnswers((a) => ({ ...a, [id]: opt }))} />
        <ConditionGroupsSection
          groups={groups}
          optsByGroup={optsByGroup}
          selected={selected}
          device={device}
          cols={tileCols}
          onPick={(g, o) => setSelected((s) => applyPick(s, g, o))}
        />
        <FunctionalIssuesSection issues={issues} picked={picked} onToggle={toggleIssue} cols={tileCols} />
      </ScrollView>
      <SellStepBar>
        <FlowCta palette={BRAND_FLOW} title="Continue" disabled={continueDisabled} onPress={onContinue} />
      </SellStepBar>
    </View>
  );
}

[... earlier output omitted: 3779 lines, 167422 characters dropped from the start ...]
                    {`拿铁因子 ¥${financialHealth.latteFactorCny.toFixed(0)} (${financialHealth.latteFactorPct}%)`}
                  </Text>
                  <Text variant="caption" style={{ color: pal.sub, fontSize: 10.5, fontFamily: theme.fontFamily.mono }}>
                    {`固定居住占比 ${financialHealth.fixedBillRatioPct}%`}
                  </Text>
                </View>
                <Text variant="caption" style={{ color: pal.sub, fontSize: 10.5 }}>
                  {t(financialHealth.diagnosisZh, financialHealth.diagnosisEn)}
                </Text>
                {/* Compound Regret Pill Simulator (消费复利后悔药) */}
                <View
                  style={{
                    marginTop: 4,
                    padding: 8,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: pal.border,
                    backgroundColor: pal.cardBg,
                    gap: 4,
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <Text variant="caption" style={{ color: pal.terracotta, fontSize: 10.5, fontWeight: '700' }}>
                      {t('「消费复利后悔药」模拟器', 'Compound Regret Pill Calculator')}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="切换消费复利后悔药计算模式"
                      onPress={() => setRegretHabitMode((prev) => !prev)}
                      style={[styles.microBtn, { paddingHorizontal: 6, paddingVertical: 1.5, backgroundColor: pal.pillBg, borderColor: pal.border }]}
                    >
                      <Text variant="caption" style={{ color: pal.goldText, fontSize: 9.5, fontWeight: '700' }}>
                        {regretHabitMode ? t('当前：按每月习惯复利', 'Mode: Monthly Habit') : t('当前：按单笔消费复利', 'Mode: Single Spend')}
                      </Text>
                    </Pressable>
                  </View>
                  <Text variant="caption" style={{ color: pal.ink, fontSize: 10.5, fontFamily: theme.fontFamily.mono }}>
                    {
                      computeCompoundRegretPill({
                        amountCny: Math.max(25, financialHealth.latteFactorCny || 120),
                        annualReturnPct: state.wealthPlan.annualReturnPct,
                        isMonthlyHabit: regretHabitMode,
                      }).headlineZh
                    }
                  </Text>
                  <Text variant="caption" style={{ color: pal.goldText, fontSize: 10.5, fontFamily: theme.fontFamily.mono }}>
                    {(() => {
                      const activeAmt = evaluateAmountExpression(amountInput) || Math.max(25, summary.totalExpenseCny || financialHealth.latteFactorCny || 120);
                      const lifeHrs = computeExpenseLifeHours(activeAmt, timePricing.breakdown.trueNetHourlyCny);
                      const buyEv = evaluateBuyTimeDecision({
                        costCny: 38,
                        savedMinutes: 45,
                        trueNetHourlyCny: timePricing.breakdown.trueNetHourlyCny,
                        focusCompoundHourlyCny: timePricing.breakdown.focusCompoundHourlyCny,
                      });
                      return timePricing.breakdown.trueNetHourlyCny > 0
                        ? `⏳ 生命工时等价：¥${activeAmt.toFixed(0)} = ${lifeHrs.labelZh}（按真实净时薪 ¥${timePricing.breakdown.trueNetHourlyCny.toFixed(1)}/h） · 打车省45m花¥38：${buyEv.verdictZh}`
                        : '⏳ 时间定价联动：在顶部「⏳ 时薪定价」或记账本配置月薪后，每笔消费将自动换算为真实生命工时';
                    })()}
                  </Text>
                </View>
              </View>
              <View style={styles.sectionTitleRow}>
                <Text variant="label" style={{ color: pal.ink, fontSize: 13.5, fontWeight: '700' }}>
                  {t('本月支出结构与近 14 日消费趋势', 'Category Breakdown & 14-Day Spend Trend')}
                </Text>
                {filterCat !== 'all' || filterAcc !== 'all' || filterOwner !== 'all' || filterDay ? (
                  <Pressable
                    onPress={() => {
                      setFilterCat('all');
                      setFilterAcc('all');
                      setFilterOwner('all');
                      setFilterDay(null);
                    }}
                    style={[styles.microBtn, { backgroundColor: pal.pillActiveBg, borderColor: pal.gold }]}
                  >
                    <Text variant="caption" style={{ color: pal.goldText, fontSize: 10 }}>
                      {t('清除筛选', 'Clear Filter')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.catBreakdownList}>
                {categoryBreakdown.slice(0, 5).map((item) => {
                  const isSelected = filterCat === item.category.id;
                  return (
                    <Pressable
                      key={item.category.id}
                      onPress={() =>
                        setFilterCat((prev) => (prev === item.category.id ? 'all' : item.category.id))
                      }
                      style={[
                        styles.catBreakdownRow,
                        isSelected ? { backgroundColor: pal.pillBg, borderRadius: 6 } : null,
                      ]}
                    >
                      <View style={styles.catBreakdownLeft}>
                        <Text variant="caption" style={{ color: pal.ink, fontSize: 11.5, fontWeight: '600' }}>
                          {t(item.category.zh, item.category.en)}
                        </Text>
                        <Text variant="caption" style={{ color: pal.muted, fontSize: 10 }}>
                          {`${item.count} ${t('笔', 'tx')} · ${item.sharePct}%`}
                        </Text>
                      </View>
                      <View style={[styles.catBarTrack, { backgroundColor: pal.pillBg }]}>
                        <View
                          style={[
                            styles.catBarFill,
                            { width: `${Math.max(6, item.sharePct)}%`, backgroundColor: item.category.color },
                          ]}
                        />
                      </View>
                      <Text
                        variant="caption"
                        style={{
                          width: 68,
                          textAlign: 'right',
                          color: pal.ink,
                          fontFamily: theme.fontFamily.mono,
                          fontWeight: '700',
                          fontSize: 11,
                        }}
                      >
                        {`¥${item.amountCny.toFixed(0)}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.dailyBarsWrap}>
                {dailyBars.map((bar) => {
                  const isSelected = filterDay === bar.localDay;
                  return (
                    <Pressable
                      key={bar.localDay}
                      onPress={() =>
                        setFilterDay((prev) => (prev === bar.localDay ? null : bar.localDay))
                      }
                      style={styles.dailyBarCol}
                    >
                      <View style={[styles.dailyBarTrack, { backgroundColor: pal.pillBg }]}>
                        <View
                          style={[
                            styles.dailyBarFill,
                            {
                              height: `${bar.heightPct}%`,
                              backgroundColor: isSelected
                                ? pal.gold
                                : bar.isToday
                                  ? pal.terracotta
                                  : bar.expenseCny > summary.dailySafeToSpendCny
                                    ? pal.danger
                                    : pal.emerald,
                            },
                          ]}
                        />
                      </View>
                      <Text
                        variant="caption"
                        style={{
                          fontSize: 9,
                          fontFamily: theme.fontFamily.mono,
                          color: isSelected || bar.isToday ? pal.goldText : pal.muted,
                          fontWeight: isSelected || bar.isToday ? '700' : '400',
                        }}
                      >
                        {bar.shortLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            ) : null}

            {/* Bottom-Right Card: Daily Grouped Transaction Stream */}
            <View style={[styles.rightCard, { backgroundColor: pal.cardBg, borderColor: pal.border }]}>
              <View style={styles.sectionTitleRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Text variant="label" style={{ color: pal.ink, fontSize: 13.5, fontWeight: '700' }}>
                    {t('收支流水明细', 'Transaction Ledger')}
                  </Text>
                  {(
                    [
                      { id: 'all', label: t('全部', 'All') },
                      { id: 'me', label: state.coupleProfile.myName },
                      { id: 'partner', label: state.coupleProfile.partnerName },
                      { id: 'shared', label: t('共同', 'Joint') },
                    ] as const
                  ).map((item) => {
                    const active = filterOwner === item.id;
                    return (
                      <Pressable
                        key={`stream-own-${item.id}`}
                        onPress={() => setFilterOwner(item.id)}
                        style={[
                          styles.microBtn,
                          {
                            paddingHorizontal: 7,
                            paddingVertical: 2.5,
                            backgroundColor: active ? pal.pillActiveBg : pal.pillBg,
                            borderColor: active ? pal.gold : pal.border,
                          },
                        ]}
                      >
                        <Text
                          variant="caption"
                          style={{
                            fontSize: 10,
                            fontWeight: active ? '700' : '500',
                            color: active ? pal.goldText : pal.sub,
                          }}
                        >
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder={t('搜索备注或分类…', 'Search transactions…')}
                  placeholderTextColor={pal.muted}
                  style={[
                    styles.searchField,
                    { backgroundColor: pal.inputBg, borderColor: pal.border, color: pal.ink },
                    Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as ViewStyle) : null,
                  ]}
                />
              </View>

              {groupedDays.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text variant="caption" style={{ color: pal.muted }}>
                    {t('暂无匹配的收支记录，可在上方输入自然语言或点击分类入账。', 'No matching transactions yet.')}
                  </Text>
                </View>
              ) : (
                <View style={styles.dayGroupsStack}>
                  {groupedDays.slice(0, 6).map((group) => (
                    <View
                      key={group.localDay}
                      style={[styles.dayGroupCard, { backgroundColor: pal.cardElevated, borderColor: pal.border }]}
                    >
                      <View style={[styles.dayGroupHeader, { borderBottomColor: pal.border }]}>
                        <Text variant="caption" style={{ color: pal.sub, fontWeight: '700', fontSize: 11 }}>
                          {`${formatMonthDay(group.localDay)} ${weekdayLabel(group.localDay).replace('星期', '周')}`}
                        </Text>
                        <View style={{ flexDirection: 'row', gap: 10 }}>
                          {group.expenseCny > 0 ? (
                            <Text variant="caption" style={{ color: pal.sub, fontFamily: theme.fontFamily.mono, fontSize: 10.5 }}>
                              {`${t('支', 'Out')} -¥${group.expenseCny.toFixed(2)}`}
                            </Text>
                          ) : null}
                          {group.incomeCny > 0 ? (
                            <Text variant="caption" style={{ color: pal.emerald, fontFamily: theme.fontFamily.mono, fontSize: 10.5 }}>
                              {`${t('收', 'In')} +¥${group.incomeCny.toFixed(2)}`}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      {group.items.map((tx) => {
                        const cat = getLedgerCategoryMeta(tx.categoryId);
                        const acc = getLedgerAccountMeta(tx.accountId);
                        const ownerMeta = getOwnerBadgeMeta(tx.owner, state.coupleProfile);
                        const bookMeta = getLedgerBookMeta(tx.ledgerId, ledgerBooks);
                        const isEditingTx = editingTxId === tx.id;
                        return (
                          <View key={tx.id}>
                            <View style={styles.txRow}>
                              <View style={styles.txLeft}>
                                <View
                                  style={[
                                    styles.txIconBadge,
                                    { backgroundColor: `${cat.color}18`, borderColor: `${cat.color}55` },
                                  ]}
                                >
                                  <Text variant="caption" style={{ fontSize: 11, fontWeight: '700', color: cat.color }}>
                                    {cat.icon}
                                  </Text>
                                </View>
                                <View style={{ gap: 1 }}>
                                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                                    <Text variant="caption" style={{ color: pal.ink, fontSize: 12, fontWeight: '600' }}>
                                      {tx.note}
                                    </Text>
                                    <View
                                      style={[
                                        styles.ownerMiniTag,
                                        { backgroundColor: `${ownerMeta.color}18`, borderColor: `${ownerMeta.color}55` },
                                      ]}
                                    >
                                      <Text variant="caption" style={{ color: ownerMeta.color, fontSize: 9, fontWeight: '700' }}>
                                        {ownerMeta.zh}
                                      </Text>
                                    </View>
                                    <View
                                      style={[
                                        styles.ownerMiniTag,
                                        { backgroundColor: `${bookMeta.color}16`, borderColor: `${bookMeta.color}55` },
                                      ]}
                                    >
                                      <Text variant="caption" style={{ color: bookMeta.color, fontSize: 9, fontWeight: '700' }}>
                                        {t(bookMeta.zh, bookMeta.en)}
                                      </Text>
                                    </View>
                                  </View>
                                  <Text variant="caption" style={{ color: pal.muted, fontSize: 10 }}>
                                    {`${t(cat.zh, cat.en)} · ${t(acc.zh, acc.en)}`}
                                  </Text>
                                </View>
                              </View>
                              <View style={styles.txRight}>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={`编辑账单 ${tx.note}`}
                                  onPress={() => startEditTransaction(tx)}
                                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                                >
                                  <Text
                                    variant="label"
                                    style={{
                                      fontFamily: theme.fontFamily.mono,
                                      fontSize: 12.5,
                                      fontWeight: '700',
                                      color: tx.kind === 'expense' ? pal.ink : pal.emerald,
                                    }}
                                  >
                                    {`${tx.kind === 'expense' ? '-' : '+'}¥${tx.amountCny.toFixed(2)}`}
                                  </Text>
                                  <View
                                    style={[
                                      styles.microBtn,
                                      {
                                        paddingHorizontal: 5,
                                        paddingVertical: 1.5,
                                        backgroundColor: isEditingTx ? pal.pillActiveBg : pal.pillBg,
                                        borderColor: isEditingTx ? pal.gold : pal.border,
                                      },
                                    ]}
                                  >
                                    <Text variant="caption" style={{ color: isEditingTx ? pal.goldText : pal.sub, fontSize: 9.5 }}>
                                      {isEditingTx ? t('收起', 'Close') : t('编辑', 'Edit')}
                                    </Text>
                                  </View>
                                </Pressable>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={`对账单 ${tx.note} 发送双人聊天留言`}
                                  onPress={() => {
                                    setQuotedTxForChat({
                                      txId: tx.id,
                                      note: tx.note,
                                      amountCny: tx.amountCny,
                                      kind: tx.kind,
                                      ledgerTitle: bookMeta.zh,
                                    });
                                    setLedgerSubView('coop');
                                    setShowCoupleChatDrawer(true);
                                  }}
                                  style={[styles.microBtn, { paddingHorizontal: 6, paddingVertical: 2, backgroundColor: pal.pillBg, borderColor: pal.border }]}
                                >
                                  <Text variant="caption" style={{ color: pal.sub, fontSize: 9.5 }}>
                                    {t('留言', 'Chat')}
                                  </Text>
                                </Pressable>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={`删除账单 ${tx.note}`}
                                  onPress={() => {
                                    const next = removeLedgerTransaction(tx.id);
                                    setState(next);
                                    playCashRegisterTick('undo');
                                  }}
                                  style={[styles.deleteTxBtn, { backgroundColor: pal.pillBg }]}
                                >
                                  <Text variant="caption" style={{ color: pal.muted, fontSize: 10 }}>
                                    ×
                                  </Text>
                                </Pressable>
                              </View>
                            </View>
                            {isEditingTx ? (
                              <View
                                style={{
                                  paddingHorizontal: 10,
                                  paddingVertical: 8,
                                  gap: 6,
                                  backgroundColor: pal.cardBg,
                                  borderTopWidth: 1,
                                  borderTopColor: pal.goldBorder,
                                }}
                              >
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                  <Text variant="caption" style={{ color: pal.goldText, fontSize: 10, fontWeight: '700' }}>¥</Text>
                                  <TextInput
                                    value={editTxAmount}
                                    onChangeText={setEditTxAmount}
                                    onSubmitEditing={() => handleSaveTransactionEdit(tx)}
                                    placeholder="金额"
                                    style={[styles.miniNameInput, { width: 68, backgroundColor: pal.inputBg, borderColor: pal.gold, color: pal.ink }]}
                                  />
                                  <TextInput
                                    value={editTxNote}
                                    onChangeText={setEditTxNote}
                                    onSubmitEditing={() => handleSaveTransactionEdit(tx)}
                                    placeholder="备注"
                                    style={[styles.noteField, { flex: 1, minWidth: 120, height: 26, fontSize: 11, backgroundColor: pal.inputBg, borderColor: pal.border, color: pal.ink }]}
                                  />
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`保存账单 ${tx.note} 修改`}
                                    onPress={() => handleSaveTransactionEdit(tx)}
                                    style={[styles.microBtn, { backgroundColor: pal.pillActiveBg, borderColor: pal.gold }]}
                                  >
                                    <Text variant="caption" style={{ color: pal.goldText, fontSize: 10, fontWeight: '700' }}>
                                      {t('保存修改', 'Save')}
                                    </Text>
                                  </Pressable>
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                  <Text variant="caption" style={{ color: pal.muted, fontSize: 9.5 }}>{t('账本:', 'Book:')}</Text>
                                  {ledgerBooks.map((b) => {
                                    const sel = editTxLedgerId === b.id;
                                    return (
                                      <Pressable
                                        key={b.id}
                                        onPress={() => setEditTxLedgerId(b.id)}
                                        style={[styles.microBtn, { paddingHorizontal: 6, paddingVertical: 1.5, backgroundColor: sel ? `${b.color}22` : pal.pillBg, borderColor: sel ? b.color : pal.border }]}
                                      >
                                        <Text variant="caption" style={{ color: sel ? b.color : pal.sub, fontSize: 9.5 }}>{`[${b.icon}] ${b.zh}`}</Text>
                                      </Pressable>
                                    );
                                  })}
                                  <Text variant="caption" style={{ color: pal.muted, fontSize: 9.5, marginLeft: 4 }}>{t('账户:', 'Acc:')}</Text>
                                  {LEDGER_ACCOUNTS.map((a) => {
                                    const sel = editTxAccount === a.id;
                                    return (
                                      <Pressable
                                        key={a.id}
                                        onPress={() => setEditTxAccount(a.id)}
                                        style={[styles.microBtn, { paddingHorizontal: 6, paddingVertical: 1.5, backgroundColor: sel ? `${a.color}22` : pal.pillBg, borderColor: sel ? a.color : pal.border }]}
                                      >
                                        <Text variant="caption" style={{ color: sel ? a.color : pal.sub, fontSize: 9.5 }}>{a.zh}</Text>
                                      </Pressable>
                                    );
                                  })}
                                  <Text variant="caption" style={{ color: pal.muted, fontSize: 9.5, marginLeft: 4 }}>{t('归属:', 'By:')}</Text>
                                  {(['me', 'partner', 'shared'] as const).map((ow) => {
                                    const om = getOwnerBadgeMeta(ow, state.coupleProfile);
                                    const sel = editTxOwner === ow;
                                    return (
                                      <Pressable
                                        key={ow}
                                        onPress={() => setEditTxOwner(ow)}
                                        style={[styles.microBtn, { paddingHorizontal: 6, paddingVertical: 1.5, backgroundColor: sel ? pal.pillActiveBg : pal.pillBg, borderColor: sel ? pal.gold : pal.border }]}
                                      >
                                        <Text variant="caption" style={{ color: sel ? pal.goldText : pal.sub, fontSize: 9.5 }}>{om.zh}</Text>
                                      </Pressable>
                                    );
                                  })}
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                  <Text variant="caption" style={{ color: pal.muted, fontSize: 9.5 }}>{t('分类:', 'Cat:')}</Text>
                                  {LEDGER_CATEGORIES.filter((c) => c.kind === tx.kind).map((c) => {
                                    const sel = editTxCategory === c.id;
                                    return (
                                      <Pressable
                                        key={c.id}
                                        onPress={() => setEditTxCategory(c.id)}
                                        style={[styles.microBtn, { paddingHorizontal: 6, paddingVertical: 1.5, backgroundColor: sel ? `${c.color}22` : pal.pillBg, borderColor: sel ? c.color : pal.border }]}
                                      >
                                        <Text variant="caption" style={{ color: sel ? c.color : pal.sub, fontSize: 9.5 }}>{`[${c.icon}] ${c.zh}`}</Text>
                                      </Pressable>
                                    );
                                  })}
                                </View>
                              </View>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  ))}
                </View>
              )}
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  coupleBanner: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  coupleLeftCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  coupleAvatarPill: {
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 6,
    borderWidth: 1,
  },
  coupleRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  miniNameInput: {
    width: 60,
    height: 24,
    paddingHorizontal: 6,
    borderRadius: 5,
    borderWidth: 1,
    fontSize: 10.5,
  },
  drawerPanel: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    gap: 8,
  },
  mergeTextarea: {
    minHeight: 68,
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    fontFamily: theme.fontFamily.mono,
    fontSize: 11,
  },
  topCockpit: {
    padding: 14,
    borderBottomWidth: 1,
    gap: 12,
  },
  topMetricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  metricCard: {
    flex: 1,
    minWidth: 215,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 11,
    borderWidth: 1,
    gap: 5,
  },
  metricHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  bigAmountText: {
    fontSize: 21,
    lineHeight: 26,
    fontFamily: theme.fontFamily.mono,
    fontWeight: '700',
  },
  budgetProgressTrack: {
    height: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  budgetProgressFill: {
    height: '100%',
    borderRadius: 999,
  },
  inlineBudgetEditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  budgetInput: {
    flex: 1,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    fontFamily: theme.fontFamily.mono,
    fontSize: 12,
  },
  smartBarRow: {
    gap: 8,
  },
  smartInputCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  smartInput: {
    flex: 1,
    minWidth: 240,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: 1,
    fontSize: 12.5,
  },
  smartSubmitBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  presetChip: {
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 6,
    borderWidth: 1,
  },
  wealthCardWrap: {
    marginHorizontal: 14,
    marginTop: 12,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    gap: 11,
  },
  slidersGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  sliderCard: {
    flex: 1,
    minWidth: 220,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
    gap: 5,
  },
  sliderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  sliderControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sliderStepBtn: {
    width: 22,
    height: 22,
    borderRadius: 5,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sliderTrackContainer: {
    flex: 1,
    height: 24,
    justifyContent: 'center',
    position: 'relative',
  },
  sliderVisualTrack: {
    height: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  sliderVisualFill: {
    height: '100%',
    borderRadius: 999,
  },
  milestoneHorizonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  horizonCard: {
    flex: 1,
    minWidth: 130,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    gap: 2,
  },
  mainSplitGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 14,
    gap: 12,
  },
  leftPanelCard: {
    flex: 1,
    minWidth: 295,
    padding: 13,
    borderRadius: 12,
    borderWidth: 1,
    gap: 11,
  },
  rightPanelStack: {
    flex: 1.35,
    minWidth: 320,
    gap: 12,
  },
  rightCard: {
    padding: 13,
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  kindSwitchPill: {
    flexDirection: 'row',
    borderRadius: 7,
    padding: 2,
    gap: 2,
  },
  kindSwitchBtn: {
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 5,
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  categoryCell: {
    width: '31%',
    minWidth: 82,
    flexGrow: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  monogramCircle: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountSelectorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  accountChip: {
    flex: 1,
    minWidth: 88,
    paddingVertical: 5.5,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
  },
  keypadInputBox: {
    gap: 8,
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  amountField: {
    flex: 1,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    fontFamily: theme.fontFamily.mono,
    fontSize: 14,
    fontWeight: '700',
  },
  noteField: {
    flex: 1,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 12,
  },
  saveLedgerBtn: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickCalcRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  calcKeyBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  recurringRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  walletSection: {
    paddingTop: 4,
    gap: 7,
  },
  walletGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  walletCard: {
    width: '47%',
    flexGrow: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    gap: 3,
  },
  catBreakdownList: {
    gap: 6,
  },
  catBreakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 3,
    paddingHorizontal: 4,
  },
  catBreakdownLeft: {
    width: 128,
    gap: 1,
  },
  catBarTrack: {
    flex: 1,
    height: 7,
    borderRadius: 999,
    overflow: 'hidden',
  },
  catBarFill: {
    height: '100%',
    borderRadius: 999,
  },
  dailyBarsWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 68,
    paddingTop: 8,
    paddingHorizontal: 4,
    gap: 4,
  },
  dailyBarCol: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    height: '100%',
  },
  dailyBarTrack: {
    flex: 1,
    width: '100%',
    maxWidth: 14,
    borderRadius: 4,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  dailyBarFill: {
    width: '100%',
    borderRadius: 4,
  },
  searchField: {
    width: 185,
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 1,
    fontSize: 11,
  },
  emptyBox: {
    paddingVertical: 18,
    alignItems: 'center',
  },
  dayGroupsStack: {
    gap: 9,
  },
  dayGroupCard: {
    borderRadius: 9,
    borderWidth: 1,
    overflow: 'hidden',
  },
  dayGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  txLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  txIconBadge: {
    width: 26,
    height: 26,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownerMiniTag: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
  },
  txRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  deleteTxBtn: {
    width: 20,
    height: 20,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  microBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 6,
    borderWidth: 1,
  },
});

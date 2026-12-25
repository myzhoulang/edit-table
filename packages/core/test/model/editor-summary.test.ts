import { describe, expect, it } from 'vitest';
import { normalizeConfig, TableConfigError } from '../../src/model/config';
import type { TableConfig } from '../../src/types';

describe('编辑与汇总配置校验', () => {
  it('拒绝引用不存在或重复的统计展示项', () => {
    const config: TableConfig = {
      columns: [{ field: 'name', title: '名称' }],
      summary: {
        display: { items: ['unknown'] },
        items: [{ key: 'count', label: '记录数', compute: ({ rows }) => rows.length }],
      },
    };
    expect(() => normalizeConfig(config)).toThrow('未知统计项：unknown');
    config.summary!.display = { items: ['count', 'count'] };
    expect(() => normalizeConfig(config)).toThrow('标识为空或重复：count');
  });

  it('全局或动态日期列的无效快捷项返回明确的配置路径', () => {
    const config: TableConfig = {
      columns: [{ field: 'date', title: '日期', editor: (): 'date' => 'date' }],
      editorOptions: { date: { shortcuts: [{ label: '今天', getDate: '不是函数' }] } },
    };
    expect(() => normalizeConfig(config)).toThrow('editorOptions.date.shortcuts');
    config.editorOptions = {};
    config.columns[0]!.editorProps = { shortcuts: [{ getDate: (): Date => new Date() }] };
    expect(() => normalizeConfig(config)).toThrow(TableConfigError);
    expect(() => normalizeConfig(config)).toThrow('columns[0].editorProps.shortcuts');
  });

  it('多行编辑器及关闭快捷项、汇总展示的配置有效', () => {
    const config: TableConfig = {
      columns: [
        { field: 'name', title: '名称', editor: 'textarea', editable: true },
        { field: 'date', title: '日期', editor: 'date', editorProps: { shortcuts: [] } },
      ],
      editorOptions: { date: { shortcuts: false } },
      summary: { items: [], display: false },
    };
    expect(() => normalizeConfig(config)).not.toThrow();
  });
});

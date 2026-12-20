import { describe, expect, it } from 'vitest'
import { findAll } from '../src/shared/find-text'

describe('findAll', () => {
  it('finds every match and ignores case', () => {
    // Act and assert
    expect(findAll('Add a + add', 'ADD')).toEqual([0, 8])
  })

  it('does not overlap matches', () => {
    // Act and assert
    expect(findAll('aaaa', 'aa')).toEqual([0, 2])
  })

  it('has no match for an empty query or a missing text', () => {
    // Act and assert
    expect(findAll('abc', '')).toEqual([])
    expect(findAll('abc', 'd')).toEqual([])
  })

  it('treats the characters of the query as plain text, not as a pattern', () => {
    // Act and assert
    expect(findAll('a.b a+b', '.')).toEqual([1])
    expect(findAll('a.b a+b', 'a+b')).toEqual([4])
  })
})

describe('findAll options', () => {
  it('can match the case exactly', () => {
    // Act and assert
    expect(findAll('Add add ADD', 'add', { caseSensitive: true })).toEqual([4])
    expect(findAll('Add add ADD', 'add', { caseSensitive: false })).toEqual([0, 4, 8])
  })

  it('can match whole words only', () => {
    // Act and assert
    expect(findAll('list.filter(list) addlist lists _list', 'list', { wholeWord: true })).toEqual([0, 12])
  })

  it('finds a whole word that follows a rejected match', () => {
    // Act and assert
    expect(findAll('aaa aa', 'aa', { wholeWord: true })).toEqual([4])
  })

  it('combines both options', () => {
    // Act and assert
    expect(findAll('Search search addSearch', 'Search', { caseSensitive: true, wholeWord: true })).toEqual([0])
  })

  it('treats a letter with an accent as part of a word', () => {
    // Act and assert
    expect(findAll('café cafe', 'caf', { wholeWord: true })).toEqual([])
    expect(findAll('café cafe', 'cafe', { wholeWord: true })).toEqual([5])
  })
})

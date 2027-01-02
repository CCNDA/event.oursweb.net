import React, { Component, PropTypes } from 'react'
import ReactDOM from 'react-dom'
import { isEmpty, debounce } from 'lodash'
import Card from 'shared/components/wall/PostCard'
import classNames from 'classnames'
import shouldPureComponentUpdate from 'react-pure-render/function'
import { detectIE } from 'shared/utils/browser-utils'

let $
let ReactList

if (process.env.BROWSER) {
  ReactList = require('react-list')
  $ = require('jquery')
  require('css/ui/spinkit')

  // requestAnimationFrame: http://www.inazumatv.com/contents/archives/9226
  let lastTime = 0
  const vendors = ['ms', 'moz', 'webkit', 'o']
  for (let x = 0, limit = vendors.length; x < limit && !window.requestAnimationFrame; ++x) {
    window.requestAnimationFrame = window[vendors[x]+'RequestAnimationFrame'];
    window.cancelAnimationFrame = window[vendors[x]+'CancelAnimationFrame'] || window[vendors[x]+'CancelRequestAnimationFrame']
  }

  if (!window.requestAnimationFrame) {
    window.requestAnimationFrame = function (callback) {
      const currTime = new Date().getTime()
      const timeToCall = Math.max(0, 16 - (currTime - lastTime))
      const id = window.setTimeout(function () { callback( currTime + timeToCall ); }, timeToCall)
      lastTime = currTime + timeToCall
      return id
    }
  }

  if (!window.cancelAnimationFrame) {
    window.cancelAnimationFrame = function (id) {
      clearTimeout(id)
    }
  }
}

export default class PostCards extends Component {

  static propTypes = {
    posts: PropTypes.array.isRequired,
    loadFunc: PropTypes.func.isRequired,
    hasMore: PropTypes.bool.isRequired,
    diff: PropTypes.number.isRequired,
    isFetching: PropTypes.bool.isRequired,
    threshold: PropTypes.number,
    // true：不做內層固定高度捲動框，整頁自然捲動，捲到接近底部再載入下一頁（/w/today、/w/cprop/:cprop）
    useWindowScroll: PropTypes.bool
  }

  static defaultProps = {
    diff: 0,
    isFetching: false,
    threshold: 540,
    useWindowScroll: false
  }

  constructor (props) {
    super(props)
    this.state = {
      triggered: false,
      windowWidth: typeof window !== 'undefined' && window.innerWidth,
      windowHeight: typeof window !== 'undefined' && window.innerHeight
    }

    this.scrollTimeout = null
    this.lastPosition = -1
    this.rafId = null
  }

  componentDidMount () {
    window.addEventListener('resize', this.handleResize)
    this.fastScrollLoop()
  }

  componentWillReceiveProps (nextProps) {
    if (!nextProps.isFetching) {
      this.scrollTimeout = setTimeout(() => {
        this.setState({ triggered: false })
        $('#overlay').remove()
      }, 0)
    }
  }

  shouldComponentUpdate = shouldPureComponentUpdate

  componentDidUpdate () {
    // 整頁捲動版：載完一頁後清單還不夠長（捲不動）時，直接再補一頁
    if (this.props.useWindowScroll && !!this.props.hasMore) this.handleWindowInfiniteLoad()
  }

  componentWillUnmount () {
    window.removeEventListener('resize', this.handleResize)
    if (this.op) {
      clearTimeout(this.scrollTimeout)
    }
    this.lastPosition = -1
    window.cancelAnimationFrame(this.rafId)
  }

  handleResize = () => {
    this.setState({
      windowWidth: window.innerWidth, windowHeight: window.innerHeight
    })
  }

  handleScroll = (event) => {
    if (!!this.props.hasMore) {
      const nodeScroll = ReactDOM.findDOMNode(this.refs.scroll)
      this.handleInfiniteLoad(nodeScroll.scrollTop)
    }
  }

  handleInfiniteLoad = (scrollTop) => {
    const nodeScroll = ReactDOM.findDOMNode(this.refs.scroll)
    const nodeList = ReactDOM.findDOMNode(this.refs.scrollList)
    const contentHeight = $(nodeList).height() - $(nodeScroll).height()
    const loading = this.props.isFetching
    const checkPoint = (contentHeight - this.props.threshold) > 0
      ? contentHeight - this.props.threshold
      : contentHeight

    /* eslint-disable max-len */
    if (!this.state.triggered && scrollTop > checkPoint) {
      $('<div id="overlay"><div id="loading"><div class="scroll-spinner"><div class="bounce1"></div><div class="bounce2"></div><div class="bounce3"></div></div></div></div>').appendTo('.ui.scrollable')
      this.setState({ triggered: true })

      this.props.loadFunc()
    }
  }

  // 整頁捲動版：清單底部離視窗底部不到 threshold 就載入下一頁
  handleWindowInfiniteLoad = () => {
    const nodeList = ReactDOM.findDOMNode(this.refs.scrollList)
    if (!nodeList || this.state.triggered || this.props.isFetching) return
    const remaining = nodeList.getBoundingClientRect().bottom - window.innerHeight
    if (remaining < this.props.threshold) {
      this.setState({ triggered: true })
      this.props.loadFunc()
    }
  }

  fastScrollLoop = () => {
    if (this.props.useWindowScroll) {
      const scrollTop = window.pageYOffset || document.documentElement.scrollTop || 0
      if (this.lastPosition !== scrollTop) {
        this.lastPosition = scrollTop
        if (!!this.props.hasMore) this.handleWindowInfiniteLoad()
      }
      this.rafId = window.requestAnimationFrame(this.fastScrollLoop)
      return false
    }

    const nodeScroll = ReactDOM.findDOMNode(this.refs.scroll)

    if (nodeScroll) {
      const scrollTop = nodeScroll.scrollTop

      if (this.lastPosition === scrollTop) {
        this.rafId = window.requestAnimationFrame(this.fastScrollLoop)
        return false
      } else {
        this.lastPosition = scrollTop
      }

      if (!!this.props.hasMore) {
        this.handleInfiniteLoad(scrollTop)
      }
    }

    this.rafId = window.requestAnimationFrame(this.fastScrollLoop)
  }

  renderItem = (index, key) => {
    const card = this.props.posts[index]
    return (
      <Card
        key={key}
        data={card}
      />
    )
  }

  // 整頁捲動時不能給 initialIndex：react-list 一載入就會把整個視窗捲到清單開頭，第一張卡被固定選單蓋住
  renderScrollList = (type, useTranslate3d) => {
    return (
      <ReactList
        ref="scrollList"
        threshold={60}
        pageSize={240}
        initialIndex={this.props.useWindowScroll ? undefined : 0}
        itemRenderer={this.renderItem}
        length={this.props.posts.length}
        type={type}
        scrollParentGetter={this.props.useWindowScroll ? () => window : undefined}
        useTranslate3d={useTranslate3d} />
    )
  }

  render () {
    const cards = this.props.posts

    const scrollClass = classNames(
      'ui',
      'scrollable'
    )

    if (process.env.BROWSER && cards.length > 0 && this.props.useWindowScroll) {
      const isIE = detectIE()
      return (
        <div className="ui window-scroll">
          {this.renderScrollList('variable', !isIE || isIE > 11)}
          {this.props.isFetching && (
            <div className="scroll-spinner" style={{ margin: '1em auto' }}>
              <div className="bounce1"></div><div className="bounce2"></div><div className="bounce3"></div>
            </div>
          )}
        </div>
      )
    } else if (process.env.BROWSER && cards.length > 0) {
      const containerHeight = this.state.windowHeight - this.props.diff
      const isIE = detectIE()
      if (!isIE || isIE > 11) {
        const useTranslate3d = true
        return (
          <div
            className={scrollClass}
            ref="scroll"
            style={{
              maxHeight: containerHeight
            }}>
            {this.renderScrollList('variable', useTranslate3d)}
          </div>
        )
      } else {
        const useTranslate3d = false
        return (
          <div
            className={scrollClass}
            ref="scroll"
            style={{
              maxHeight: containerHeight
            }}>
            {this.renderScrollList('variable', useTranslate3d)}
          </div>
        )
      }
    } else {
      return (
        <div className="ui cards" ref="scrollable">
          {!isEmpty(cards) && cards.map(function (card) {
            return <Card key={card.id} data={card} />
          })}
        </div>
      )
    }
  }
}

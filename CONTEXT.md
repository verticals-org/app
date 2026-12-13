# Verticals

Verticals 將一隻 tokenized stock 拆做入面嘅業務，等人淨係買自己信嗰部分。呢份係 app、canvas 同 copy 共用嘅用語。

## 用語

**Stock**:
一隻 tokenized stock（例如 SPCX），係 Verticals 拆開嘅母體。MVP 只上 tokenized stock。
_Avoid_: Backing token（後端用語，同一樣嘢）、OG、asset

**Vertical**:
Stock 入面嘅一個業務（例如 SpaceX 入面嘅 Starlink、xAI），分開買賣。Receipt 市場入面係一個 receipt 數目，唔係 token；舊市場先係獨立 token。100 個齊晒全部 Vertical 等於 1 個 Stock。
_Avoid_: SU、part、segment

**Weight**:
市場而家將一隻 Stock 幾多 % 嘅價值定咗畀某個 Vertical；同一隻 Stock 嘅 weight 加埋係 100%。佢唔係持股，所以介面只會喺成隻 Stock 嘅 vertical 一齊列出嗰陣先寫 %，唔會單獨貼喺一個 Vertical 隔籬。
_Avoid_: share（已經解 pool 份額）、% of stock

## 交易

**Buy**:
用 USDC 換一個 Vertical。
_Avoid_: Long

**Sell**:
將手上嘅 Vertical 換返做 USDC。MVP 冇 Short；Sell 唔係 Short。
_Avoid_: Short、close

**Position**:
你手上持有嘅某個 Vertical，P&L 以你嘅平均買入價計。
_Avoid_: Long position、basket

## Stake

**Stake**:
將 Stock 放入佢個 pool 換 LP token，賺每單 trade 0.25% 嘅 fee。
_Avoid_: deposit、lend、provide liquidity

**LP token**:
你喺一個 Stock 個 pool 入面所佔嘅份額。

**Share**:
你喺一個 receipt 市場個 pool 入面所佔嘅份額，記喺你嘅 receipt 帳戶，唔係 token，唔可以轉俾人。舊市場仲有 LP token 同 staking mode 1 嘅 share。
_Avoid_: position（已經解「持有嘅 Vertical」）

**Receipt**:
一個錢包喺一個市場入面持有嘅 Vertical 同 Share 數目，全部記喺同一個 program 帳戶，唔係 token（後端 ADR-0015）。第一次 Buy 或者 Stake 嗰陣開戶，要俾租金。Stake 嗰陣 pool 食唔晒嘅 Vertical 即刻返到你手，可以賣；冇嘢再留喺 stake 入面。
_Avoid_: leftover、refund

**Old market**:
同一隻 Stock 已經有 receipt 市場之後，之前嗰個市場。App 標做「(Old)」，只可以 Sell 同 Withdraw，唔可以再 Buy 或者 Stake。
_Avoid_: legacy（後端用語）

**Sell All**:
一次過將一隻 Stock 入面你揀咗嘅 Vertical 換返做 Stock。齊套嗰部分原價換、冇 fee，淨低嘅先行 pool、收 0.5%。唔包括 stake。
_Avoid_: basket（後端用語）、merge

**Test USD**:
Devnet 上面代替 USDC 嘅 token，冇價值，淨係 receipt 市場收。Buy 同 Sell 用佢嗰陣，會先用參考價同 Stock 互換；冇新鮮參考價就用唔到，要改用 Stock。
_Avoid_: devnet USDC、fake USDC

**Reference price**:
Test USD 同 Stock 互換用嘅價，隔幾秒更新一次，畫面寫做「SPCXX Price」。
_Avoid_: oracle price、mark

**Mix effect**:
Pool 入面 vertical 比例變咗，對 stake 價值造成嘅影響，可正可負。「Mix loss」只喺警告句用，指負數嘅 mix effect。
_Avoid_: mix P&L、impermanent loss

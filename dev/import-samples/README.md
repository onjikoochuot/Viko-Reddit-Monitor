# Import sample files

Test inputs for the Reddit-marketing task importer. Fictional brands only: "Acme Tools" is the current brand (default when no brand line is given), "Brightdesk" is the other brand.

| File | Expected result |
|---|---|
| 01-post-alone.txt | 1 task: new post in r/tools, 0 comments, brand Acme Tools (default). |
| 02-post-3-comments.txt | 1 new post in r/HomeImprovement with 3 comments under it, brand Acme Tools (default). |
| 03-comments-other-thread.txt | 2 comments on the existing thread abc123 (r/tools), no post, brand Acme Tools (default). |
| 04-reply-to-comment.txt | 1 reply to comment kx9z2p1 (parent permalink given), brand Acme Tools (default). |
| 05-mixed-brands.txt | 3 tasks: task 1 post and task 3 comment on thread def456 with Acme Tools (default); task 2 post in r/DIY with brand Brightdesk. |
| 06-duplicates.txt | 2 identical comment tasks on thread abc123 (same text, same link); importer should keep both or flag task 2 as a duplicate, brand Acme Tools (default). |
| 07-whatsapp.txt | Chat noise ignored ("ok thanks", thumbs-up); 1 post in r/HomeImprovement (title and multi-line body joined from several messages) plus 2 comments on thread abc123; deadline Friday; note "don't mention price"; brand Acme Tools (default). |
| 08-word-table.docx | 4 tasks: task 1 post in r/HomeImprovement; tasks 2 and 3 comments under task 1 (empty thread link); task 4 comment on thread abc123 with deadline Monday; brand Acme Tools (default). |
| 09-odd-columns.xlsx | 5 tasks from Sheet1: R1 and R2 posts (r/tools, r/DIY); R3 under R1, R4 under R2, R5 under thread abc123; brand Acme Tools (default). |
| 10-long.pdf | About 6,100 characters of extractable text: 8 posts (Task 1 to Task 8), 2 comments each = 8 posts and 16 comments; brand Acme Tools (default). |
| 11-labels-loose.txt | 3 paragraphs with no labels: 2 post ideas (question-style and a paragraph about paint finish) plus 1 comment on thread abc123 (the middle paragraph); brand Acme Tools (default). |
| 17-go-to-post-make-comment.txt | 2 tasks, each a comment on the linked thread ("Go to this post:" + "Make this comment:"), no AI needed. |
| 18-task-dash-sample-comment.txt | Task N — r/sub, Go to this post, Sample comment — description |
| 19-label-without-colon.txt | Same as 18 but the label line has no colon: Sample comment — description, text on the next line |

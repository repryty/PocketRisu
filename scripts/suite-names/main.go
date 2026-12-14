// Reads "lang<TAB>word" lines, writes "hangul" lines (empty on failure).
package main

import (
	"bufio"
	"fmt"
	"os"
	"strings"

	"github.com/hangulize/hangulize"
	"github.com/hangulize/hangulize/translit"
)

func main() {
	translit.Install()
	in := bufio.NewScanner(os.Stdin)
	out := bufio.NewWriter(os.Stdout)
	defer out.Flush()
	for in.Scan() {
		parts := strings.SplitN(in.Text(), "\t", 2)
		h, err := hangulize.Hangulize(parts[0], parts[1])
		if err != nil {
			h = ""
		}
		fmt.Fprintln(out, h)
	}
}
